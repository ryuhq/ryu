import { describe, expect, test } from "bun:test";
import type { LiteralMessage } from "@ryu/i18n/react";
import { DESKTOP_ONBOARDING_PHASES } from "@/src/lib/desktop-onboarding-state.ts";
import {
	agentRefusalSentence,
	agentSuggestionsFailureMessage,
	PHASE_SUBTITLES,
	PHASE_TITLES,
	ROTATING_SUBTITLES,
} from "./OnboardingPage.copy.ts";

const tl: LiteralMessage = (source, values) =>
	`[${source}]${values ? JSON.stringify(values) : ""}`;

describe("agent suggestion refusals", () => {
	test("a refusal is one sentence with the mode title translated", () => {
		expect(
			agentRefusalSentence(tl, "Scout", "Its own identity", "No sandbox.")
		).toBe(
			'[{name} can\'t start as "{mode}": {reason}]{"name":"Scout","mode":"[Its own identity]","reason":"No sandbox."}'
		);
	});

	test("a missing Core reason uses the catalogued generic sentence", () => {
		expect(agentRefusalSentence(tl, "Scout", "Both", null)).toContain(
			'"reason":"[Ryu won\'t start this agent.]"'
		);
	});

	test("failed names are joined as a list in the reader's language", () => {
		const message = agentSuggestionsFailureMessage(tl, {
			blockedByLimit: false,
			createdCount: 1,
			createFailedNames: [],
			failedNames: ["Scout", "Scribe"],
			refused: [],
		});
		expect(message).toContain('"names":"Scout and Scribe"');
	});
});

describe("phase copy", () => {
	test("every title and subtitle belongs to a phase that still exists", () => {
		const phases = DESKTOP_ONBOARDING_PHASES.map(String);
		for (const copy of [PHASE_TITLES, PHASE_SUBTITLES, ROTATING_SUBTITLES]) {
			for (const phase of copy.keys()) {
				expect(phases).toContain(phase);
			}
		}
	});

	test("no copy is left for the removed agent picker", () => {
		expect([...PHASE_TITLES.keys()].map(String)).not.toContain("agents");
		expect([...PHASE_SUBTITLES.keys()].map(String)).not.toContain("agents");
		// Finishing adds no agent, so its waiting lines do not say it does.
		for (const lines of ROTATING_SUBTITLES.values()) {
			expect(lines).not.toContain("Adding your agents");
		}
	});
});
