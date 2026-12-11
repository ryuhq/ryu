//! Direct tests of the shell-string helpers. Before the split they were only
//! reached through the supply-chain and workspace checks.

use super::*;

fn words(items: &[&str]) -> Vec<String> {
    items.iter().map(|item| (*item).to_string()).collect()
}

#[test]
fn segments_split_on_unquoted_operators_only() {
    assert_eq!(
        split_shell_segments("echo 'a;b' && git status --short | wc -l\nls"),
        Some(vec![
            words(&["echo", "a;b"]),
            words(&["git", "status", "--short"]),
            words(&["wc", "-l"]),
            words(&["ls"]),
        ])
    );
    assert_eq!(split_shell_segments("  ;; "), Some(Vec::new()));
}

#[test]
fn an_escaped_operator_stays_inside_its_segment() {
    assert_eq!(
        split_shell_segments("echo a\\;b ; ls"),
        Some(vec![words(&["echo", "a;b"]), words(&["ls"])])
    );
}

#[test]
fn unbalanced_quotes_and_a_trailing_escape_do_not_parse() {
    assert_eq!(split_shell_segments("echo 'unterminated"), None);
    assert_eq!(split_shell_segments("echo \"open"), None);
    assert_eq!(split_shell_segments("echo trailing\\"), None);
}

#[test]
fn basename_drops_unix_and_windows_directories() {
    assert_eq!(command_basename("/usr/bin/git"), "git");
    assert_eq!(
        command_basename("C:\\Windows\\System32\\cmd.exe"),
        "cmd.exe"
    );
    assert_eq!(command_basename("rg"), "rg");
    assert_eq!(command_basename("dir/"), "");
}

#[test]
fn env_assignments_need_a_plain_name_before_the_equals_sign() {
    assert!(is_env_assignment("FOO=1"));
    assert!(is_env_assignment("_under_score9="));
    assert!(!is_env_assignment("=value"));
    assert!(!is_env_assignment("--flag=value"));
    assert!(!is_env_assignment("plain"));
    assert!(!is_env_assignment("a.b=c"));
}
