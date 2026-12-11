//! Install and activation of a managed Pi generation.
// test-exempt: moved verbatim out of required_update_runtime.rs; tests in required_update_runtime/tests.rs.
use super::readiness::validate;
use super::*;

pub async fn ensure_managed_pi(update: bool) -> Result<()> {
    static INSTALL: std::sync::OnceLock<tokio::sync::Mutex<()>> = std::sync::OnceLock::new();
    let _install = INSTALL
        .get_or_init(|| tokio::sync::Mutex::new(()))
        .lock()
        .await;
    let root = crate::paths::runtime_dir("pi");
    let generations = ryu_runtime_install::RuntimeGenerations::new(root.clone());
    let active = generations.active_dir()?;
    let mut current = accepted_versions(&active);
    // The top-level manifests can match while a transitive file is missing or
    // corrupt; a generation that fails readiness is repaired, not kept.
    if current.is_some() {
        match validate(&active).await {
            Ok(()) if !update => return Ok(()),
            Ok(()) => {}
            Err(error) => {
                tracing::warn!(error = %error, "managed Pi: active generation failed readiness; reinstalling");
                current = None;
            }
        }
    }
    // No usable generation (first install, or a damaged or outdated one being
    // repaired) must still end with a working agent.
    let must_install = !update || current.is_none();
    let target = match latest_versions().await {
        Ok(latest) => latest,
        Err(error) if must_install => {
            tracing::warn!(error = %error, "managed Pi: npm registry unavailable; installing the compiled baseline");
            RuntimeVersions::baseline()
        }
        Err(error) => return Err(error.context("resolve the latest managed Pi release")),
    };
    if current.as_ref() == Some(&target) {
        return Ok(());
    }
    match install_generation(&generations, &root, &target).await {
        Ok(()) => Ok(()),
        // A first install or repair must still yield a working agent when the
        // newest release fails readiness; an update keeps the active generation.
        Err(error) if must_install && target != RuntimeVersions::baseline() => {
            tracing::warn!(error = %error, versions = ?target, "managed Pi: newest release failed readiness; installing the compiled baseline");
            install_generation(&generations, &root, &RuntimeVersions::baseline()).await
        }
        Err(error) => Err(error),
    }
}

async fn install_generation(
    generations: &ryu_runtime_install::RuntimeGenerations,
    root: &Path,
    target: &RuntimeVersions,
) -> Result<()> {
    let staged = generations.stage()?;
    let prefix = staged.path();
    let prepared = async {
        std::fs::write(
            prefix.join("package.json"),
            br#"{"name":"ryu-managed-pi","private":true,"type":"module"}"#,
        )?;
        // Hold transitive dependencies to the same release-age quarantine.
        std::fs::write(
            prefix.join("bunfig.toml"),
            format!(
                "[install]\nminimumReleaseAge = {}\n",
                MINIMUM_RELEASE_AGE.num_seconds()
            ),
        )?;
        let cache = root.join("package-cache");
        std::fs::create_dir_all(&cache)?;
        let mut install = tokio::process::Command::new(tool("bun")?);
        install
            .args(["add", "--exact"])
            .args(target.specs())
            .env("BUN_INSTALL_CACHE_DIR", cache)
            .current_dir(prefix)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true)
            .no_window();
        checked_status(&mut install, Duration::from_secs(180)).await?;
        std::fs::write(bridge_entry(prefix), scoped_bridge_source(prefix)?)?;
        #[cfg(windows)]
        if prefix.join("node_modules/.bin/pi.exe").is_file() {
            std::fs::write(
                prefix.join("node_modules/.bin/pi.cmd"),
                "@\"%~dp0pi.exe\" %*\r\n",
            )?;
        }
        ensure!(
            installed_versions(prefix).as_ref() == Some(target),
            "managed Pi install resolved different versions than requested"
        );
        validate(prefix).await?;
        Ok::<(), anyhow::Error>(())
    }
    .await;
    if let Err(error) = prepared {
        if error.downcast_ref::<UnverifiedProcessDrain>().is_none() {
            return Err(error);
        }
        // A descendant may still run from this generation; mark it so startup
        // pruning keeps it.
        return Err(match generations.retain_unverified(staged) {
            Ok(path) => error.context(format!(
                "managed Pi runtime data retained at {}",
                path.display()
            )),
            Err(mark) => error.context(format!(
                "could not mark retained managed Pi runtime: {mark:#}"
            )),
        });
    }
    generations.activate(staged)?;
    tracing::info!(pi = %target.pi, bridge = %target.bridge, "managed Pi: activated runtime generation");
    Ok(())
}
