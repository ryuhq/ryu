//! `confirm_action`: a confirm card in the chat that blocks the agent until the
//! user presses one of the agent's buttons.
//!
//! The agent calls it before an outgoing email or message, a post, a delete or
//! a payment. The card rides on the same Question frame and answer waiter as
//! `ask_user` (see `handler_consent.rs`), so `/api/chat/question` answers it and
//! every client that draws a Question card can still answer. The extra
//! `confirm` object in the frame input is what the desktop draws as the confirm
//! card: title, read-only fields, a Markdown preview and the buttons.
//!
//! Two rules differ from `ask_user`:
//! - Nothing is cut. An argument over a limit is an error for the agent to fix,
//!   because the user must see everything the agent will act on.
//! - No answer is never consent. With nobody to ask, the reply tells the agent
//!   not to perform the action.

use super::*;

/// Name of the meta-tool as the agent sees it.
pub(crate) const CONFIRM_ACTION_TOOL: &str = "confirm_action";

const MAX_FIELDS: usize = 8;
const MAX_BUTTONS: usize = 4;
const MAX_TITLE_CHARS: usize = 200;
const MAX_DESCRIPTION_CHARS: usize = 600;
const MAX_LABEL_CHARS: usize = 40;
const MAX_FIELD_VALUE_CHARS: usize = 1000;
const MAX_PREVIEW_CHARS: usize = 20_000;
const MAX_NOTE_CHARS: usize = 2000;
/// How much of the preview a plain Question card (a client without the confirm
/// card) shows under the title.
const FALLBACK_PREVIEW_CHARS: usize = 600;

const BUTTON_STYLES: [&str; 4] = ["primary", "secondary", "ghost", "danger"];

/// The `confirm_action` meta-tool. Its description is the standing instruction
/// that tells agents when a confirm card is required.
pub(super) fn confirm_action_def() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": CONFIRM_ACTION_TOOL,
            "description": "Show the user a confirm card in the chat and wait for the button they press. Call this BEFORE you send an email or a message in the user's name, post or publish anything, delete data, pay or buy, or do anything else that reaches other people or cannot be undone, unless the user already approved that exact action in this conversation. Put exactly what will be sent or changed in `preview` and the facts (To, Cc, Subject, From, amount) in `fields`. For an outgoing email or message use the buttons Send (style primary), Edit (note true) and Keep draft (style ghost). The result names the button the user pressed and any note they wrote. Perform the action only after a go-ahead button was pressed. On Edit, revise and call this tool again. On any other button, a dismissal or no answer, do not perform the action. Never perform the action first and ask afterwards.",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": { "type": "string", "description": "One line that says what will happen, for example \"Send this email to Dana?\". At most 200 characters." },
                    "description": { "type": "string", "description": "Optional short context shown under the title. At most 600 characters." },
                    "danger": { "type": "boolean", "description": "True for deleting, paying or anything that cannot be undone. The card is drawn as a warning." },
                    "fields": {
                        "type": "array",
                        "maxItems": MAX_FIELDS,
                        "description": "Read-only facts, for example To, Cc, Subject, From, Amount.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "label": { "type": "string" },
                                "value": { "type": "string" }
                            },
                            "required": ["label", "value"]
                        }
                    },
                    "preview": { "type": "string", "description": "Markdown preview of exactly what will be sent or changed, for example the full email body. At most 20000 characters." },
                    "buttons": {
                        "type": "array",
                        "maxItems": MAX_BUTTONS,
                        "description": "The choices, in reading order. Omit for Confirm and Cancel.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "id": { "type": "string", "description": "Stable id returned to you, for example send, edit, keep_draft. Defaults to the label in lower case." },
                                "label": { "type": "string", "description": "Button text in the user's language. At most 40 characters." },
                                "style": { "type": "string", "enum": BUTTON_STYLES, "description": "primary for the go-ahead, danger for delete or pay, ghost for the quiet way out." },
                                "confirm": { "type": "boolean", "description": "Needs a second press. Always on for style danger." },
                                "note": { "type": "boolean", "description": "Opens a text box so the user can say what to change. The text comes back with the answer." }
                            },
                            "required": ["label"]
                        }
                    }
                },
                "required": ["title"]
            }
        }
    })
}

/// One button of the card.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct ConfirmButton {
    pub(super) id: String,
    pub(super) label: String,
    pub(super) style: &'static str,
    pub(super) confirm: bool,
    pub(super) note: bool,
}

/// A validated confirm card.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct ConfirmCard {
    pub(super) title: String,
    pub(super) description: Option<String>,
    pub(super) danger: bool,
    pub(super) fields: Vec<(String, String)>,
    pub(super) preview: Option<String>,
    pub(super) buttons: Vec<ConfirmButton>,
}

/// What the user's answer means: the record kept on the card and the text the
/// agent reads.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct ConfirmOutcome {
    pub(super) record: Value,
    pub(super) reply: String,
}

/// A trimmed, non-empty string argument within `max` characters.
fn text_arg(source: &Value, key: &str, max: usize, what: &str) -> Result<Option<String>, String> {
    let Some(raw) = source.get(key).filter(|value| !value.is_null()) else {
        return Ok(None);
    };
    let Some(text) = raw.as_str() else {
        return Err(format!("{what} must be a string"));
    };
    let text = text.trim();
    if text.is_empty() {
        return Ok(None);
    }
    let length = text.chars().count();
    if length > max {
        return Err(format!(
            "{what} is {length} characters; the limit is {max}. Shorten it and call the tool again"
        ));
    }
    Ok(Some(text.to_owned()))
}

/// A button id from its label: lower case, with runs of other characters as `_`.
fn button_id_from(label: &str) -> String {
    let mut id = String::new();
    for ch in label.chars().flat_map(char::to_lowercase) {
        if ch.is_alphanumeric() {
            id.push(ch);
        } else if !id.ends_with('_') && !id.is_empty() {
            id.push('_');
        }
    }
    id.trim_end_matches('_').to_owned()
}

fn default_buttons() -> Vec<ConfirmButton> {
    vec![
        ConfirmButton {
            id: "confirm".to_owned(),
            label: "Confirm".to_owned(),
            style: "primary",
            confirm: false,
            note: false,
        },
        ConfirmButton {
            id: "cancel".to_owned(),
            label: "Cancel".to_owned(),
            style: "ghost",
            confirm: false,
            note: false,
        },
    ]
}

fn parse_buttons(args: &Value) -> Result<Vec<ConfirmButton>, String> {
    let Some(raw) = args.get("buttons").filter(|value| !value.is_null()) else {
        return Ok(default_buttons());
    };
    let Some(items) = raw.as_array() else {
        return Err("`buttons` must be an array".to_owned());
    };
    if items.is_empty() {
        return Ok(default_buttons());
    }
    if items.len() > MAX_BUTTONS {
        return Err(format!(
            "`buttons` has {} items; the limit is {MAX_BUTTONS}",
            items.len()
        ));
    }
    let mut buttons: Vec<ConfirmButton> = Vec::with_capacity(items.len());
    for (index, item) in items.iter().enumerate() {
        let what = format!("`buttons[{index}].label`");
        let Some(label) = text_arg(item, "label", MAX_LABEL_CHARS, &what)? else {
            return Err(format!("{what} is required"));
        };
        let style = match item.get("style").and_then(Value::as_str) {
            None => {
                if index == 0 {
                    "primary"
                } else {
                    "secondary"
                }
            }
            Some(name) => BUTTON_STYLES
                .iter()
                .copied()
                .find(|known| *known == name)
                .ok_or_else(|| {
                    format!(
                        "`buttons[{index}].style` must be one of primary, secondary, ghost, danger"
                    )
                })?,
        };
        let mut id = text_arg(item, "id", MAX_LABEL_CHARS, "a button id")?
            .unwrap_or_else(|| button_id_from(&label));
        if id.is_empty() {
            id = format!("button_{}", index + 1);
        }
        if buttons.iter().any(|known| known.id == id) {
            return Err(format!("button id `{id}` is used twice; ids must differ"));
        }
        let flag = |key: &str| item.get(key).and_then(Value::as_bool).unwrap_or(false);
        buttons.push(ConfirmButton {
            id,
            label,
            style,
            confirm: flag("confirm") || style == "danger",
            note: flag("note"),
        });
    }
    Ok(buttons)
}

fn parse_fields(args: &Value) -> Result<Vec<(String, String)>, String> {
    let Some(raw) = args.get("fields").filter(|value| !value.is_null()) else {
        return Ok(Vec::new());
    };
    let Some(items) = raw.as_array() else {
        return Err("`fields` must be an array".to_owned());
    };
    if items.len() > MAX_FIELDS {
        return Err(format!(
            "`fields` has {} items; the limit is {MAX_FIELDS}. Move the rest into `preview`",
            items.len()
        ));
    }
    let mut fields = Vec::with_capacity(items.len());
    for (index, item) in items.iter().enumerate() {
        let label_name = format!("`fields[{index}].label`");
        let value_name = format!("`fields[{index}].value`");
        let label = text_arg(item, "label", MAX_LABEL_CHARS, &label_name)?;
        let value = text_arg(item, "value", MAX_FIELD_VALUE_CHARS, &value_name)?;
        match (label, value) {
            (Some(label), Some(value)) => fields.push((label, value)),
            // A field the agent left empty carries nothing to show.
            (_, None) => {}
            (None, _) => return Err(format!("{label_name} is required")),
        }
    }
    Ok(fields)
}

/// Validate the tool arguments. The error text is written for the agent.
pub(super) fn parse_confirm_card(args: &Value) -> Result<ConfirmCard, String> {
    let Some(title) = text_arg(args, "title", MAX_TITLE_CHARS, "`title`")? else {
        return Err("confirm_action needs a non-empty `title`".to_owned());
    };
    Ok(ConfirmCard {
        title,
        description: text_arg(args, "description", MAX_DESCRIPTION_CHARS, "`description`")?,
        danger: args.get("danger").and_then(Value::as_bool).unwrap_or(false),
        fields: parse_fields(args)?,
        preview: text_arg(args, "preview", MAX_PREVIEW_CHARS, "`preview`")?,
        buttons: parse_buttons(args)?,
    })
}

impl ConfirmCard {
    /// The `confirm` object the desktop draws the card from.
    pub(super) fn payload(&self) -> Value {
        let mut payload = json!({
            "title": self.title,
            "danger": self.danger,
            "fields": self
                .fields
                .iter()
                .map(|(label, value)| json!({ "label": label, "value": value }))
                .collect::<Vec<_>>(),
            "buttons": self
                .buttons
                .iter()
                .map(|button| json!({
                    "id": button.id,
                    "label": button.label,
                    "style": button.style,
                    "confirm": button.confirm,
                    "note": button.note,
                }))
                .collect::<Vec<_>>(),
        });
        if let Some(description) = &self.description {
            payload["description"] = Value::String(description.clone());
        }
        if let Some(preview) = &self.preview {
            payload["preview"] = Value::String(preview.clone());
        }
        payload
    }

    /// Plain text under the title of a Question card on a client that has no
    /// confirm card: the description, the fields and the start of the preview.
    fn fallback_description(&self) -> Option<String> {
        let mut lines: Vec<String> = Vec::new();
        if let Some(description) = &self.description {
            lines.push(description.clone());
        }
        for (label, value) in &self.fields {
            lines.push(format!("{label}: {value}"));
        }
        if let Some(preview) = &self.preview {
            let mut start: String = preview.chars().take(FALLBACK_PREVIEW_CHARS).collect();
            if preview.chars().count() > FALLBACK_PREVIEW_CHARS {
                start.push('…');
            }
            lines.push(start);
        }
        (!lines.is_empty()).then(|| lines.join("\n"))
    }

    /// The Question frame input: one single-choice question whose options are
    /// the buttons, plus the `confirm` payload.
    pub(super) fn question_input(&self, tool_call_id: &str, is_async: bool) -> Value {
        let mut question = json!({
            "id": "q-0",
            "title": self.title,
            "kind": "single",
            "options": self
                .buttons
                .iter()
                .map(|button| json!({ "id": button.id, "label": button.label }))
                .collect::<Vec<_>>(),
        });
        if let Some(description) = self.fallback_description() {
            question["description"] = Value::String(description);
        }
        json!({
            "toolCallId": tool_call_id,
            "async": is_async,
            "questions": [question],
            "totalQuestions": 1,
            "questionIndex": 1,
            "confirm": self.payload(),
        })
    }

    /// Read the user's answer (the `/api/chat/question` answers array).
    pub(super) fn outcome(&self, answers: &Value, answered_at: &str) -> ConfirmOutcome {
        let first = answers.as_array().and_then(|items| items.first());
        let picked = first
            .and_then(|answer| answer.get("selectedIds"))
            .and_then(Value::as_array)
            .and_then(|ids| ids.first())
            .and_then(Value::as_str);
        let note = first
            .and_then(|answer| answer.get("text"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(|text| text.chars().take(MAX_NOTE_CHARS).collect::<String>());
        // A plain Question card may hand back the label instead of the id.
        let button = picked.and_then(|picked| {
            self.buttons
                .iter()
                .find(|button| button.id == picked)
                .or_else(|| {
                    self.buttons
                        .iter()
                        .find(|button| button.label.eq_ignore_ascii_case(picked))
                })
        });
        let Some(button) = button else {
            let mut record = json!({ "dismissed": true, "answeredAt": answered_at });
            let mut reply = format!(
                "The user closed the confirm card \"{}\" without pressing a button. This is NOT a confirmation: do not perform the action.",
                self.title
            );
            if let Some(note) = note {
                reply.push_str(&format!(" They wrote: {note}"));
                record["note"] = Value::String(note);
            }
            return ConfirmOutcome { record, reply };
        };
        let mut record = json!({
            "buttonId": button.id,
            "label": button.label,
            "style": button.style,
            "answeredAt": answered_at,
        });
        let mut reply = format!(
            "The user pressed \"{}\" (id `{}`) on the confirm card \"{}\".",
            button.label, button.id, self.title
        );
        if let Some(note) = note {
            reply.push_str(&format!(" Their note: {note}"));
            record["note"] = Value::String(note);
        }
        reply.push_str(
            " Perform the action only if this button is the go-ahead. If it asks for changes, revise and ask again with confirm_action. Otherwise do not perform the action.",
        );
        ConfirmOutcome { record, reply }
    }
}

#[path = "confirm_dispatch.rs"]
mod dispatch;

#[cfg(test)]
#[path = "confirm_tests.rs"]
mod tests;
