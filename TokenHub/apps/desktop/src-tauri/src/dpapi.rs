//! Windows DPAPI (crypt32) wrapper. New secrets use CurrentUser scope (`enc:v2:`);
//! legacy `enc:v1:` values (machine scope, written by WPF/older builds) are still readable.

use base64::Engine as _;
use std::ffi::c_void;

const PREFIX_V1: &str = "enc:v1:";
const PREFIX_V2: &str = "enc:v2:";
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
    "TokenHub"
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect()
}

/// Encrypts a secret for settings.json. Plain text and already-encrypted values pass through.
pub fn protect(plain: &str) -> String {
    if plain.is_empty() || is_ciphertext(plain) {
        return plain.to_string();
    }
    let mut bytes = plain.as_bytes().to_vec();
    let mut blob_in = DataBlob {
        cb_data: bytes.len() as u32,
        pb_data: bytes.as_mut_ptr(),
    };
    let mut blob_out = DataBlob {
        cb_data: 0,
        pb_data: std::ptr::null_mut(),
    };
    let desc = description();
    let ok = unsafe {
        CryptProtectData(
            &mut blob_in,
            desc.as_ptr(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            CRYPTPROTECT_UI_FORBIDDEN,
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
    format!("{PREFIX_V2}{out}")
}

fn decrypt(bytes: &mut [u8], flags: u32) -> Option<String> {
    let mut blob_in = DataBlob {
        cb_data: bytes.len() as u32,
        pb_data: bytes.as_mut_ptr(),
    };
    let mut blob_out = DataBlob {
        cb_data: 0,
        pb_data: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptUnprotectData(
            &mut blob_in,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            flags,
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

/// Decrypts an `enc:v2:` (current user) or legacy `enc:v1:` value. Plain text passes
/// through; undecryptable ciphertext returns None.
pub fn unprotect(stored: &str) -> Option<String> {
    if stored.is_empty() {
        return Some(String::new());
    }
    let (cipher, legacy) = if let Some(rest) = stored.strip_prefix(PREFIX_V2) {
        (rest, false)
    } else if let Some(rest) = stored.strip_prefix(PREFIX_V1) {
        (rest, true)
    } else {
        return Some(stored.to_string());
    };
    let mut bytes = base64::engine::general_purpose::STANDARD
        .decode(cipher)
        .ok()?;
    if !legacy {
        return decrypt(&mut bytes, CRYPTPROTECT_UI_FORBIDDEN);
    }
    decrypt(&mut bytes, CRYPTPROTECT_UI_FORBIDDEN).or_else(|| {
        decrypt(
            &mut bytes,
            CRYPTPROTECT_LOCAL_MACHINE | CRYPTPROTECT_UI_FORBIDDEN,
        )
    })
}

/// True when the stored value is DPAPI ciphertext (current or legacy format).
pub fn is_ciphertext(value: &str) -> bool {
    value.starts_with(PREFIX_V2) || value.starts_with(PREFIX_V1)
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
