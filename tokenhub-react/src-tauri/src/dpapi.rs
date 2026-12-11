//! Windows DPAPI (crypt32) wrapper, compatible with the WPF app's `enc:v1:` values.
//! Machine scope + UI forbidden, no entropy — exactly what TokenHub/Services/Dpapi.cs uses.

use base64::Engine as _;
use std::ffi::c_void;

const PREFIX: &str = "enc:v1:";
const CRYPTPROTECT_LOCAL_MACHINE: u32 = 0x4;
const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

#[repr(C)]
struct DataBlob {
    cb_data: u32,
    pb_data: *mut u8,
}

#[link(name = "crypt32")]
extern "system" {
    fn CryptProtectData(
        data_in: *mut DataBlob,
        description: *const u16,
        entropy: *mut c_void,
        reserved: *mut c_void,
        prompt: *mut c_void,
        flags: u32,
        data_out: *mut DataBlob,
    ) -> i32;
    fn CryptUnprotectData(
        data_in: *mut DataBlob,
        description: *mut *mut u16,
        entropy: *mut c_void,
        reserved: *mut c_void,
        prompt: *mut c_void,
        flags: u32,
        data_out: *mut DataBlob,
    ) -> i32;
}

#[link(name = "kernel32")]
extern "system" {
    fn LocalFree(mem: *mut c_void) -> *mut c_void;
}

fn description() -> Vec<u16> {
    "TokenHub".encode_utf16().chain(std::iter::once(0)).collect()
}

/// Encrypts a secret for settings.json. Plain text and already-encrypted values pass through.
pub fn protect(plain: &str) -> String {
    if plain.is_empty() || plain.starts_with(PREFIX) {
        return plain.to_string();
    }
    let mut bytes = plain.as_bytes().to_vec();
    let mut blob_in = DataBlob { cb_data: bytes.len() as u32, pb_data: bytes.as_mut_ptr() };
    let mut blob_out = DataBlob { cb_data: 0, pb_data: std::ptr::null_mut() };
    let desc = description();
    let ok = unsafe {
        CryptProtectData(
            &mut blob_in,
            desc.as_ptr(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            CRYPTPROTECT_LOCAL_MACHINE | CRYPTPROTECT_UI_FORBIDDEN,
            &mut blob_out,
        )
    };
    if ok == 0 || blob_out.pb_data.is_null() {
        return plain.to_string();
    }
    let out = unsafe {
        let slice = std::slice::from_raw_parts(blob_out.pb_data, blob_out.cb_data as usize);
        let encoded = base64::engine::general_purpose::STANDARD.encode(slice);
        LocalFree(blob_out.pb_data as *mut c_void);
        encoded
    };
    format!("{PREFIX}{out}")
}

/// Decrypts an `enc:v1:` value. Plain text passes through; undecryptable ciphertext returns None.
pub fn unprotect(stored: &str) -> Option<String> {
    if stored.is_empty() {
        return Some(String::new());
    }
    if !stored.starts_with(PREFIX) {
        return Some(stored.to_string());
    }
    let mut bytes = base64::engine::general_purpose::STANDARD
        .decode(&stored[PREFIX.len()..])
        .ok()?;
    let mut blob_in = DataBlob { cb_data: bytes.len() as u32, pb_data: bytes.as_mut_ptr() };
    let mut blob_out = DataBlob { cb_data: 0, pb_data: std::ptr::null_mut() };
    let ok = unsafe {
        CryptUnprotectData(
            &mut blob_in,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            CRYPTPROTECT_LOCAL_MACHINE | CRYPTPROTECT_UI_FORBIDDEN,
            &mut blob_out,
        )
    };
    if ok == 0 || blob_out.pb_data.is_null() {
        return None;
    }
    unsafe {
        let slice = std::slice::from_raw_parts(blob_out.pb_data, blob_out.cb_data as usize);
        let out = String::from_utf8_lossy(slice).to_string();
        LocalFree(blob_out.pb_data as *mut c_void);
        Some(out)
    }
}

/// True when the stored value is DPAPI ciphertext this machine cannot read.
pub fn is_ciphertext(value: &str) -> bool {
    value.starts_with(PREFIX)
}

/// WhatsApp-style mask used everywhere a key could be shown.
pub fn mask(key: &str) -> String {
    if key.is_empty() {
        return "(нет)".to_string();
    }
    let chars: Vec<char> = key.chars().collect();
    if chars.len() <= 12 {
        return format!("{}…", chars[0]);
    }
    let head: String = chars[..8].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}…{tail}")
}
