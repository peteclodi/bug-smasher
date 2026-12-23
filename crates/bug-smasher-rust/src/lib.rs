/// Placeholder module for the native Rust Bug Smasher SDK (implemented in Phase 4).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SdkInfo {
    /// Semantic version of the crate.
    pub version: &'static str,
}

/// Returns metadata about the `bug-smasher-rust` crate.
pub fn sdk_info() -> SdkInfo {
    SdkInfo {
        version: env!("CARGO_PKG_VERSION"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sdk_info_has_version() {
        let info = sdk_info();
        assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
    }
}
