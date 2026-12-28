-- Encrypted JSON with the OpenPGP public key that forwards to this inbox are encrypted with. NULL means off.
ALTER TABLE destinations ADD COLUMN pgp_key TEXT;
