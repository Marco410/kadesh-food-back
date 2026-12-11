-- refresh_tokens is looked up by refresh_token on every /refresh-token call and
-- cleaned up by (username, tenant_id). The primary key starts with device_id,
-- so both queries currently do a full table scan.

ALTER TABLE `refresh_tokens`
  ADD INDEX `idx_refresh_tokens_token` (`refresh_token`(255)),
  ADD INDEX `idx_refresh_tokens_user_tenant` (`username`, `tenant_id`);
