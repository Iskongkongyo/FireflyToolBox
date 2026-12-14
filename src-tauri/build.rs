fn main() {
    let target_os = std::env::var("CARGO_CFG_TARGET_OS");
    if target_os.as_deref() == Ok("windows") {
        // The bundle uses the ICO directly, but the executable embeds it at build time.
        println!("cargo:rerun-if-changed=icons/icon.ico");
    }
    // NDK 26 does not default to 16 KiB ELF/RELRO alignment. Set both flags
    // on the final Android library without changing dependency compilation.
    if target_os.as_deref() == Ok("android") {
        println!("cargo:rustc-link-arg=-Wl,-z,max-page-size=16384");
        println!("cargo:rustc-link-arg=-Wl,-z,common-page-size=16384");
    }
    println!("cargo:rerun-if-env-changed=FIREFLY_MESSAGES_URL");
    println!("cargo:rerun-if-env-changed=FIREFLY_REPOSITORY_TEST_URL");
    println!("cargo:rerun-if-changed=remote-messages.json");
    tauri_build::build()
}
