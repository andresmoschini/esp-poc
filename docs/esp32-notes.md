# ESP32 and RISC-V technical notes

Technical reference for `esp-poc` hardware targets, memory budgets, TLS/HTTP runtime behavior, build
configuration, and host-side test boundaries. Process rules and invariants live in
[AGENTS.md](../AGENTS.md) and [CONTRIBUTING.md](../CONTRIBUTING.md).

## Why the quality gate is JavaScript instead of `cargo xtask`

`.cargo/config.toml` sets `[build] target = "riscv32imc-unknown-none-elf"` so that a bare
`cargo build` targets the microcontroller. That configuration applies to every crate in the tree, so
a host-side `xtask` crate is compiled for the chip and fails with `can't find crate for std`. Cargo
has no per-crate `[target]` table, reads configuration from the current directory upward rather than
from `--manifest-path`, and hard-coding a host triple into an alias breaks on other machines
including CI.

Node is already a prerequisite for the formatting, linting, and spell-check steps, so running the
orchestrator in `tools/gate.mjs` requires no host triple and no extra runtime. The full reasoning is
recorded in the header comment of `tools/gate.mjs`.

## Target chips and RISC-V atomics

- **Target chips:** `esp32c3` (the default) and `esp32c6`. The chip is a Cargo feature, not a
  branch: `[features]` in `Cargo.toml` routes it to each of the seven Espressif dependencies, and
  `src/` selects chip-specific code through `#[cfg(feature = ...)]`. Every `cargo` step in `GATE`
  loops over `tools/lib/chip.mjs`.
- **Default pairing:** `[build] target` in `.cargo/config.toml` and `default` in `Cargo.toml` both
  identify the default chip. Cargo reads neither from the other, so a mismatch surfaces as an
  unrelated build error that names neither file; the gate's `chips` step compares both files.
- **RISC-V atomic extensions:** `esp32c6` uses `riscv32imac-unknown-none-elf` and `esp32c3` uses
  `riscv32imc-unknown-none-elf` (no `a` extension).
  `rustc --print cfg --target riscv32imc-unknown-none-elf` reports
  `target_has_atomic_load_store="32"` with no `target_has_atomic`, and the target spec sets
  `max-atomic-width = 32` with `atomic-cas = false`. Because `compare_exchange` is unavailable at
  any width on the C3, read-modify-write operations go through `portable-atomic` in a critical
  section (recorded in `.cargo/config.toml`).
- **Generator parameters:** `src/bin/main.rs` carries one `generator parameters:` comment per chip
  inside each `#[cfg]` block that reserves that chip's pins. `esp-generate` emits only one chip's
  block on a fresh run.
- **`--all-features` contradiction:** Enabling both chip features at once produces 43 duplicate
  definitions out of `esp-metadata-generated` before anything else compiles. Each Cargo gate step
  therefore passes `--no-default-features --features <chip> --target <triple>` via
  `tools/lib/chip.mjs`. On `cargo clippy`, those arguments sit before `--`; placing them after `--`
  passes them to `clippy-driver` and fails with `error: Unrecognized option: 'no-default-features'`.

## Runtime environment, heap, and concurrency

- **`#![no_std]` and `#![no_main]` with `alloc`:** The firmware runs bare-metal with
  `build-std = ["core", "alloc"]` and two `esp_alloc::heap_allocator!` statics in `src/bin/main.rs`
  because the Wi-Fi driver, TCP/IP stack, and TLS stack allocate.
- **Heap budget:** Two heaps exist because the bootloader-reclaimed RAM region is barely larger than
  64 KiB (66320 bytes on the C3 versus 65536 bytes on the C6):
  - 64 KiB of reclaimed bootloader RAM (fits both chips).
  - 96 KiB of internal RAM, sized for the TLS handshake peak (~32 KiB). Measured: at 36 KiB the
    handshake failed with `MBEDTLS_ERR_SSL_ALLOC_FAILED` while 53336 bytes were still free; at 96
    KiB the same boot reported 114580 bytes free and completed the handshake.
- **`esp-hal/unstable`:** Required on both chips — on the C6 for the Wi-Fi peripheral singleton and
  on the C3 for the hardware `RNG` seeding the network stack (`esp-metadata` marks `RNG` unstable on
  C3 and stable on C6).
- **Locks and word-sized atomics:** `src/wifi.rs` stores radio state and `src/clock.rs` stores the
  last failure behind one `embassy-sync` critical-section lock each, wrapping a `RefCell`. On a
  single-core MCU at two reads per second, nothing locks recursively and no interrupt handler
  touches either static. Clock counters remain one-word atomics because neither RISC-V target offers
  an atomic wider than 32 bits (`AtomicU64` does not exist on either target).
- **`esp-radio` optimization:** `esp-radio` is pinned to `=1.0.0-beta.1` and has `opt-level = 3`
  overrides in both profiles in `Cargo.toml`; without `opt-level = 3`, Wi-Fi fails to connect.

## TLS, trust anchor, and entropy

- **Prebuilt `mbedtls-rs`:** The comment on `mbedtls-rs` in `Cargo.toml` records the exact feature
  set backed by prebuilt binaries. Enabling features outside that set triggers a source build that
  expects `CMake`, Clang, and a RISC-V C cross-compiler. Two deliberate omissions sit on that
  boundary:
  - `hook-wall-clock` (the only way to make MbedTLS check certificate validity dates, which is why
    `src/tls.rs` notes dates are unchecked).
  - `ssl-*-content-len-*` (which is why the 16 KiB TLS record buffers are paid for out of the 96 KiB
    internal heap).
- **Root certificate in `certs/`:** Holds the single root CA this firmware trusts. If the target API
  moves behind another authority, handshakes fail with a verification error until `certs/` and
  `certs/README.md` are updated. `.gitattributes` marks `.der` files as binary and
  `.editorconfig-checker.json` excludes `certs/.*\.der$`.
- **TRNG startup timing:** `TrngSource::new` reprograms the SAR ADC, which on the C6 prevents the
  Wi-Fi station from joining if enabled before the network is up (`src/tls.rs`). Plain `Rng`
  implements only `RngCore` (not `CryptoRng`) and is pseudo-random without RF or ADC active, so TLS
  key material relies on the hardware TRNG once Wi-Fi is up.

## HTTPS reporting and `edge-http`

- **Unauthenticated `401` baseline:** `src/report.rs` currently sends no `Authorization` header, so
  the Worker API replies `401` on each pass and logs that response. Because the transport is HTTPS
  on port 443 via `src/tls.rs`, a bearer token can be added safely over the wire when needed.
- **API target variables:** `EVENTS_API_HOST` and `EVENTS_API_PORT` default to the deployed Worker
  and port 443; `EVENTS_API_HOST` is printed only when DNS resolution fails.
- **One connection per exchange (`edge-nal`):** `src/tls.rs` explains why each report opens a fresh
  connection. Reuse failures only appear across at least two reporting intervals (five minutes
  apart), because a first exchange succeeds before a second fails.
- **`edge-http` `Connection` state machine:** `io::client::Connection` drives TCP connect and the
  TLS handshake inside `initiate_request` (carrying the 20-second handshake timeout budget in
  `src/report.rs`). Right after it, the `the API's certificate verified: …` log line is read back
  off the connection — the runtime evidence that the server certificate was verified. A refused
  connection, failed handshake, and unsent request head share that single call and error path.
- **Header capacity and lifetime:** Response headers are parsed into `Headers`, whose `set` panics
  with `No space left` rather than returning an error; `HEADERS` in `src/report.rs` is sized at 16
  for the 10 headers the Worker returns. The `Content-Length` header borrows from a
  `heapless::String<20>` that outlives the header slice.
- **Read before close, close on every path:** Requests send `Connection: close` so the server closes
  after answering. `once` reads the full reply before closing (closing the write half first signals
  EOF before the server responds) and closes on every exit path because MbedTLS logs a warning if an
  open session is dropped.
- **HTTP response framing:** TCP `read` returns whatever bytes have arrived rather than a complete
  HTTP message (a 650-byte response with a 25-byte status line can arrive fragmented). `Connection`
  reads the response head with `exact = true` until complete.

## Build-time configuration and logging

- **`.cargo/config.toml`, `.cargo/esp-config.toml`, and `.cargo/local.toml`:** `.cargo/config.toml`
  holds the generated target, runners, build flags, and `include` directives pulling in both
  `.cargo/esp-config.toml` (tracked defaults: `DEFMT_LOG`, `EVENTS_API_HOST`, `EVENTS_API_PORT`) and
  `.cargo/local.toml` (untracked secrets: `WIFI_SSID`, `WIFI_PASSWORD`, plus any local overrides;
  values compiled from `.cargo/local.toml` are embedded into the flash image). Measured precedence:
  shell environment variables win over both files, and `.cargo/local.toml` wins over
  `.cargo/esp-config.toml`.
- **`esp-config` crate options:** Espressif crates expose additional build-time configuration
  through environment variables documented in their linked "Additional configuration" sections, and
  `esp-config` provides a CLI for inspecting and setting those options.
- **`option_env!` fallbacks:** `src/report.rs` keeps `option_env!` fallbacks so CI and the gate
  compile with an empty `.cargo/local.toml` and even if `esp-generate` drops keys from
  `.cargo/esp-config.toml`.
- **`defmt` logging:** Default filter is `DEFMT_LOG=info` in `.cargo/esp-config.toml`. The pinned
  `defmt` version expects positional or integer-named placeholders (`info!("{}", x)`) and rejects
  captured identifiers and `{=expr}` when `expr` is not a type name.
- **Board flashing and radio caveats:** See [README.md](../README.md#on-the-board) and
  [README.md](../README.md#a-green-gate-does-not-mean-the-firmware-works).

## What the gate can and cannot verify

- **No bare-metal test harness:** A `#![no_std]` `#![no_main]` binary has no `test` crate
  (`cargo clippy --all-targets` fails with `can't find crate for test`). `src/wifi.rs`,
  `src/ntp.rs`, `src/clock.rs`, `src/status.rs`, `src/tls.rs`, `src/report.rs`, and
  `src/bin/main.rs` depend on `esp-hal`, the network stack, or the MCU scheduler and require
  hardware to run. Certificate chain verification against `certs/` is likewise observable only in a
  board log line.
- **Host-testable boundary (`crates/poc-domain`):** Hardware-independent logic lives in
  `crates/poc-domain` (zero dependencies, `#![no_std]`, compiles for both MCU and host) split into
  `address`, `clock`, `ntp`, and `event` with one integration test file each: calendar arithmetic,
  SNTP header parsing/encoding, clock age (`clock::source` over `Setting`), and API event JSON /
  timestamp / reply-body formatting. HTTP framing previously lived there and moved to `edge-http`.
- **Out-of-tree Cargo for `test-firmware`:** `.cargo/config.toml` sets `[build] target` and
  `build-std`, and Cargo merges config arrays rather than replacing them.
  `tools/lib/firmware-tests.mjs` invokes `cargo test --manifest-path ...` from an empty temporary
  directory outside the repository so those MCU settings are not loaded during host test runs.
- **Editor triple (`.vscode/settings.json`):** Restates the default target triple for rust-analyzer
  and is not checked by the `chips` gate step; staleness causes phantom editor errors rather than
  build failures.

## Useful references

- esp-generate: <https://github.com/esp-rs/esp-generate>
- esp-config: <https://docs.espressif.com/projects/rust/esp-config/latest/esp_config/>
- esp-hal docs: <https://docs.espressif.com/projects/rust/esp-hal/1.2.2/index.html>
- esp-hal additional configuration:
  <https://docs.espressif.com/projects/rust/esp-hal/1.2.2/esp32c6/esp_hal/index.html#additional-configuration>
- esp-bootloader-esp-idf additional configuration:
  <https://docs.espressif.com/projects/rust/esp-bootloader-esp-idf/latest/esp32c6/esp_bootloader_esp_idf/index.html#additional-configuration>
- esp-backtrace additional configuration:
  <https://docs.espressif.com/projects/rust/esp-backtrace/latest/esp_backtrace/index.html#additional-configuration>
- esp-hal examples: <https://github.com/esp-rs/esp-hal/tree/esp-hal-v1.2.2/examples>
- mbedtls-rs: <https://github.com/esp-rs/mbedtls-rs> (build script documents the prebuilt-or-compile
  boundary)
- mbedtls-rs examples: <https://github.com/esp-rs/mbedtls-rs/tree/main/examples/esp> (bare-metal
  `esp-hal` with `embassy-net`)
