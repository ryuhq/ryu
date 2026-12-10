//! Tests of the lifecycle operations, moved out of plugins/lifecycle.rs. This file holds
//! the shared helpers; every child starts with `use super::*;`.

use super::*;
use crate::plugin_manifest::schema::RunnableEntry;
use crate::plugin_manifest::PluginManifest;
use crate::runnable::RunnableKind;

mod dependencies;
mod disable_grants;
mod install_enable;
mod uninstall;
mod update_semver;

fn make_manifest(id: &str, version: &str, grants: Vec<&str>) -> PluginManifest {
    PluginManifest {
        id: id.to_owned(),
        name: "Test App".to_owned(),
        version: version.to_owned(),
        runnables: vec![RunnableEntry {
            id: "agent-x".to_owned(),
            name: "Agent X".to_owned(),
            kind: RunnableKind::Agent,
            config: None,
        }],
        permission_grants: grants.into_iter().map(str::to_owned).collect(),
        companion: None,
        ..Default::default()
    }
}

fn store() -> PluginStore {
    PluginStore::open_in_memory().unwrap()
}

/// Serialize the tests that mutate the process-global `RYU_STUB_GRANT_VALIDATION`
/// env var. Rust runs tests in parallel, so without this they clobber each
/// other's save/restore and one sees the var cleared mid-flight — falling
/// through to a real Gateway call (127.0.0.1:7981) that is not running. The
/// function-local `static` is a single shared lock; hold the guard for the
/// whole test body (fine under the current-thread `#[tokio::test]` runtime).
fn stub_grants_guard() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// A manifest with plugin-to-plugin dependencies. `deps` = `(id, min_version)`.
fn make_dep_manifest(id: &str, version: &str, deps: &[(&str, Option<&str>)]) -> PluginManifest {
    use crate::plugin_manifest::{AppDependency, Requires};
    PluginManifest {
        requires: Some(Requires {
            apps: deps
                .iter()
                .map(|(d, mv)| AppDependency {
                    id: (*d).to_owned(),
                    min_version: mv.map(str::to_owned),
                })
                .collect(),
            capabilities: vec![],
            grants: vec![],
        }),
        ..make_manifest(id, version, vec![])
    }
}

/// Enter stub-grant mode for the duration of a test (deps are grant-validated
/// individually, so these tests need the Gateway stub).
struct StubGrants {
    _guard: std::sync::MutexGuard<'static, ()>,
    prev: Option<String>,
}
impl StubGrants {
    fn on() -> Self {
        let guard = stub_grants_guard();
        let prev = std::env::var(super::ENV_STUB_GRANTS).ok();
        std::env::set_var(super::ENV_STUB_GRANTS, "1");
        Self {
            _guard: guard,
            prev,
        }
    }
}
impl Drop for StubGrants {
    fn drop(&mut self) {
        match &self.prev {
            Some(v) => std::env::set_var(super::ENV_STUB_GRANTS, v),
            None => std::env::remove_var(super::ENV_STUB_GRANTS),
        }
    }
}

/// Force stub mode OFF for the duration of a test, so grant validation makes a
/// REAL call to the (deliberately unreachable) Gateway URL and fails closed.
/// Takes the same lock as [`StubGrants`] so the two can never interleave.
struct NoStubGrants {
    _guard: std::sync::MutexGuard<'static, ()>,
    prev: Option<String>,
}
impl NoStubGrants {
    fn on() -> Self {
        let guard = stub_grants_guard();
        let prev = std::env::var(super::ENV_STUB_GRANTS).ok();
        std::env::remove_var(super::ENV_STUB_GRANTS);
        Self {
            _guard: guard,
            prev,
        }
    }
}
impl Drop for NoStubGrants {
    fn drop(&mut self) {
        if let Some(v) = &self.prev {
            std::env::set_var(super::ENV_STUB_GRANTS, v);
        }
    }
}
