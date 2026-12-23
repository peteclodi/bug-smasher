use wasm_bindgen::prelude::*;

/// Returns the crate version string for smoke-checking the WASM bridge.
#[wasm_bindgen]
pub fn bug_smasher_wasm_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_is_non_empty() {
        assert_ne!(bug_smasher_wasm_version(), "");
    }
}
