-- The sender name format "Name via Cuttlepost" was saved under the product's former name.
UPDATE settings SET value = 'via_cuttlepost'
WHERE key = 'forwarded_from_format' AND value = 'via_hidemyemail';
