-- A blank saved setting switches the environment value off. Rows saved blank before this migration
-- meant "use the environment", so mark them as defaults with updated_at = 0.
UPDATE settings SET updated_at = 0
WHERE value = '' AND key IN (
  'ses_region', 'ses_access_key_id', 'ses_secret_access_key',
  's3_inbound_bucket', 'sns_allowed_topic_arn', 'sns_inbound_topic_arn'
);
