//! The workspace rule: a path from the database is used only when it is the
//! real folder `agent-<uuid>` of that agent, and only three things are read
//! from it.

use super::super::openbot_fixture_tests::{Install, AGENT_A, AGENT_B};
use super::*;

/// Make `link` a symbolic link to the folder `target`. False where the
/// platform or the account does not allow it; the test then skips that case.
fn link_dir(target: &Path, link: &Path) -> bool {
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, link).is_ok()
    }
    #[cfg(windows)]
    {
        std::os::windows::fs::symlink_dir(target, link).is_ok()
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = (target, link);
        false
    }
}

#[test]
fn the_folder_name_comes_from_the_uuid_of_the_agent_id() {
    let uuid = "11111111-1111-4111-8111-111111111111";
    assert_eq!(workspace_segment(AGENT_A).as_deref(), Some(AGENT_A));
    assert_eq!(workspace_segment(uuid).as_deref(), Some(AGENT_A));
    assert_eq!(
        workspace_segment("agent-ABCDEF00-1111-4111-8111-111111111111").as_deref(),
        Some("agent-abcdef00-1111-4111-8111-111111111111")
    );
    for bad in [
        "",
        "agent-",
        "agent-1234",
        "agent-11111111-1111-4111-8111-11111111111g",
        "agent-11111111-1111-4111-8111-1111111111111",
        "agent-11111111_1111-4111-8111-111111111111",
        "agent-../../../../../../../../../etc",
    ] {
        assert_eq!(workspace_segment(bad), None, "{bad}");
    }
}

#[test]
fn the_real_workspace_of_the_agent_is_accepted() {
    let install = Install::new();
    let workspace = install.add_agent(AGENT_A, "Ada", "You help.\n");
    let stored = workspace.to_string_lossy().to_string();
    let trusted = trusted_workspace(AGENT_A, &stored).unwrap();
    assert_eq!(trusted, workspace.canonicalize().unwrap());
    // The id may be stored without its prefix, and the path with spaces around it.
    let uuid = AGENT_A.trim_start_matches("agent-");
    assert_eq!(
        trusted_workspace(uuid, &format!("  {stored} ")),
        Some(trusted)
    );
}

#[test]
fn any_other_path_is_refused_and_nothing_is_read_from_it() {
    let install = Install::new();
    let workspace = install.add_agent(AGENT_A, "Ada", "You help.\n");
    let other = install.add_agent(AGENT_B, "Bea", "You plan.\n");
    let plain = install.workspaces.join("documents");
    std::fs::create_dir_all(&plain).unwrap();
    std::fs::write(plain.join("AGENTS.md"), "not an agent workspace").unwrap();
    let file = install.workspaces.join("file");
    std::fs::create_dir_all(&file).unwrap();
    let file = file.join(AGENT_A);
    std::fs::write(&file, "a file with the right name").unwrap();
    let text = |path: &Path| path.to_string_lossy().to_string();

    let refused = [
        // Another folder, and the app data folder itself.
        text(&plain),
        text(&install.root),
        // The workspace of another agent.
        text(&other),
        // Not absolute.
        AGENT_A.to_string(),
        format!("Agents/{AGENT_A}"),
        // A `..` segment, even when the path leads to the real workspace.
        format!("{}/../{AGENT_A}", text(&plain)),
        format!("{}\\..\\{AGENT_A}", text(&plain)),
        // Missing, a file, empty, and far too long.
        text(&install.workspaces.join("gone").join(AGENT_A)),
        text(&file),
        String::new(),
        format!("{}{}", text(&workspace), "/".repeat(2000)),
        format!("{}\0", text(&workspace)),
    ];
    for path in &refused {
        assert_eq!(trusted_workspace(AGENT_A, path), None, "{path}");
    }
    // An id without a uuid has no workspace at all.
    assert_eq!(trusted_workspace("main", &text(&workspace)), None);
}

#[cfg(windows)]
#[test]
fn a_network_or_device_path_is_refused_without_being_touched() {
    for path in [
        format!("\\\\ryu-test-no-such-host\\share\\{AGENT_A}"),
        format!("\\\\?\\UNC\\ryu-test-no-such-host\\share\\{AGENT_A}"),
        format!("\\\\.\\pipe\\{AGENT_A}"),
        format!("//ryu-test-no-such-host/share/{AGENT_A}"),
    ] {
        let started = std::time::Instant::now();
        assert_eq!(trusted_workspace(AGENT_A, &path), None, "{path}");
        // No name lookup and no sign-in attempt happened.
        assert!(
            started.elapsed() < std::time::Duration::from_secs(2),
            "{path}"
        );
    }
}

#[test]
fn a_link_with_the_right_name_is_refused() {
    let install = Install::new();
    let real = install.workspaces.join("somewhere-else");
    std::fs::create_dir_all(&real).unwrap();
    std::fs::write(real.join("AGENTS.md"), "reached through a link").unwrap();
    let link = install.workspace_of(AGENT_A);
    if !link_dir(&real, &link) {
        return;
    }
    assert_eq!(trusted_workspace(AGENT_A, &link.to_string_lossy()), None);
}

#[test]
fn instructions_are_read_bounded_and_never_through_a_link_out() {
    let install = Install::new();
    let workspace = install.add_agent(AGENT_A, "Ada", "\n  You help.  \n");
    let workspace = trusted_workspace(AGENT_A, &workspace.to_string_lossy()).unwrap();
    assert_eq!(agents_md(&workspace).as_deref(), Some("You help."));

    std::fs::write(workspace.join("AGENTS.md"), "  \n").unwrap();
    assert_eq!(agents_md(&workspace), None);
    std::fs::write(
        workspace.join("AGENTS.md"),
        "x".repeat(MAX_AGENTS_MD_BYTES as usize + 1),
    )
    .unwrap();
    assert_eq!(agents_md(&workspace), None);
    std::fs::write(workspace.join("AGENTS.md"), [0xff_u8, 0xfe, 0x00]).unwrap();
    assert_eq!(agents_md(&workspace), None);
    std::fs::remove_file(workspace.join("AGENTS.md")).unwrap();
    assert_eq!(agents_md(&workspace), None);

    // `.openbot` is a link to a folder outside the workspace.
    let outside = install.workspaces.join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(
        outside.join("skills-lock.json"),
        r#"{ "skills": { "a": { "slug": "planted" } } }"#,
    )
    .unwrap();
    if link_dir(&outside, &workspace.join(".openbot")) {
        assert!(locked_slugs(&workspace).is_empty());
    }
}

#[test]
fn only_the_skills_the_lock_lists_are_offered() {
    let install = Install::new();
    let workspace = install.add_agent(AGENT_A, "Ada", "");
    let workspace = trusted_workspace(AGENT_A, &workspace.to_string_lossy()).unwrap();
    assert!(locked_slugs(&workspace).is_empty());
    assert!(locked_skills(&workspace).is_empty());

    install.add_locked_skill(&workspace, "weekly-report");
    install.add_locked_skill(&workspace, "trip_notes.v2");
    // A built-in skill has a folder and no entry in the lock.
    let built_in = workspace.join(".agents/skills/openbot-data");
    std::fs::create_dir_all(&built_in).unwrap();
    std::fs::write(built_in.join("SKILL.md"), "Built in.\n").unwrap();
    assert_eq!(
        locked_slugs(&workspace),
        vec!["trip_notes.v2", "weekly-report"]
    );
    let skills = locked_skills(&workspace);
    assert_eq!(skills.len(), 2);
    assert_eq!(skills[1].0, "weekly-report");
    assert_eq!(
        skills[1].1,
        workspace
            .join(".agents")
            .join("skills")
            .join("weekly-report")
    );
    assert_eq!(skill_dir(&workspace, "openbot-data"), Some(built_in));

    // A locked slug with no folder, with no SKILL.md, or with an oversized one.
    let lock = workspace.join(".openbot/skills-lock.json");
    std::fs::write(
        &lock,
        r#"{ "skills": {
            "1": { "slug": "weekly-report" }, "2": { "slug": "weekly-report" },
            "3": { "slug": "no-folder" }, "4": { "slug": "../../outside" },
            "5": { "slug": ".hidden" }, "6": { "slug": "a/b" }, "7": { "slug": 7 },
            "8": { "name": "no slug" }, "9": "text", "10": { "slug": "empty-folder" } } }"#,
    )
    .unwrap();
    std::fs::create_dir_all(workspace.join(".agents/skills/empty-folder")).unwrap();
    assert_eq!(
        locked_slugs(&workspace),
        vec!["empty-folder", "no-folder", "weekly-report"]
    );
    let offered: Vec<String> = locked_skills(&workspace)
        .into_iter()
        .map(|(slug, _)| slug)
        .collect();
    assert_eq!(offered, vec!["weekly-report"]);
    std::fs::write(
        workspace.join(".agents/skills/weekly-report/SKILL.md"),
        "x".repeat(MAX_SKILL_MD_BYTES as usize + 1),
    )
    .unwrap();
    assert!(locked_skills(&workspace).is_empty());

    std::fs::write(&lock, "not json").unwrap();
    assert!(locked_slugs(&workspace).is_empty());
    std::fs::write(&lock, r#"{ "skills": [] }"#).unwrap();
    assert!(locked_slugs(&workspace).is_empty());
}

#[test]
fn a_skill_folder_that_is_a_link_is_refused() {
    let install = Install::new();
    let workspace = install.add_agent(AGENT_A, "Ada", "");
    let workspace = trusted_workspace(AGENT_A, &workspace.to_string_lossy()).unwrap();
    install.add_locked_skill(&workspace, "linked");
    let folder = workspace.join(".agents/skills/linked");
    std::fs::remove_dir_all(&folder).unwrap();
    let outside = install.workspaces.join("outside-skill");
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("SKILL.md"), "Outside the workspace.\n").unwrap();
    if !link_dir(&outside, &folder) {
        return;
    }
    assert_eq!(locked_slugs(&workspace), vec!["linked"]);
    assert_eq!(skill_dir(&workspace, "linked"), None);
    assert!(locked_skills(&workspace).is_empty());
}

#[test]
fn a_slug_is_one_safe_folder_name() {
    for good in ["a", "weekly-report", "trip_notes.v2", "A1"] {
        assert!(is_skill_slug(good), "{good}");
    }
    for bad in [
        "",
        ".",
        "..",
        ".git",
        "a..b",
        "a/b",
        "a\\b",
        "a b",
        "a:b",
        &"a".repeat(65),
    ] {
        assert!(!is_skill_slug(bad), "{bad}");
    }
}
