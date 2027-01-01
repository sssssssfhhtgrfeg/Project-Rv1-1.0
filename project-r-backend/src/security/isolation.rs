use project_r_shared::AccountVault;

/// Ensures that any account stamped with `stw_max_applied = true` is locked to
/// Sandbox / Offline mode and cannot commit Online Progression rewards,
/// match progression, or leaderboard mutations.
pub fn ensure_online_progression_allowed(vault: &AccountVault) -> Result<(), String> {
    if vault.stw_max_applied {
        return Err(
            "Online Progression blocked (403): account has Sandbox STW Max Inventory applied. Run Reset STW Inventory first."
                .to_string(),
        );
    }
    Ok(())
}

/// Checks whether custom dual-element or 6x stacked perks are permitted on this account.
#[allow(dead_code)]
pub fn allows_sandbox_modded_perks(vault: &AccountVault) -> bool {
    vault.stw_max_applied
        || vault.progression_mode == project_r_shared::ProgressionMode::UnlockAll
}

#[cfg(test)]
mod tests {
    use super::*;
    use project_r_shared::ProgressionMode;

    #[test]
    fn blocks_online_progression_after_stw_max_applied() {
        let mut vault = crate::catalog::build_default_vault(
            "iso_test",
            "IsoTest",
            ProgressionMode::Progression,
            0,
            0,
        );
        assert!(ensure_online_progression_allowed(&vault).is_ok());
        vault.stw_max_applied = true;
        assert!(ensure_online_progression_allowed(&vault).is_err());
    }
}
