use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use std::{error::Error, fs};

fn main() -> Result<(), Box<dyn Error>> {
    let installer = std::env::args()
        .nth(1)
        .ok_or("Pass the signed installer path")?;
    let config: serde_json::Value =
        serde_json::from_slice(&fs::read("src-tauri/tauri.conf.json")?)?;
    let public_key = config["plugins"]["updater"]["pubkey"]
        .as_str()
        .ok_or("Missing public key")?;
    let version = config["version"].as_str().ok_or("Missing version")?;
    let public_key = String::from_utf8(STANDARD.decode(public_key.trim())?)?;
    let signature = fs::read_to_string(format!("{installer}.sig"))?;
    let signature = String::from_utf8(STANDARD.decode(signature.trim())?)?;
    let public_key = PublicKey::decode(&public_key)?;
    let signature = Signature::decode(&signature)?;
    let bytes = fs::read(installer)?;
    public_key.verify(&bytes, &signature, true)?;
    let signed_version = signature
        .trusted_comment()
        .split('\t')
        .find_map(|field| field.strip_prefix("version:"));
    if signed_version != Some(version) {
        return Err("Signature is not bound to this release version".into());
    }
    if public_key
        .verify(b"altered installer contents", &signature, true)
        .is_ok()
    {
        return Err("Signature verification did not reject altered data".into());
    }
    println!("Installer signature and signed version verified; altered data rejected.");
    Ok(())
}
