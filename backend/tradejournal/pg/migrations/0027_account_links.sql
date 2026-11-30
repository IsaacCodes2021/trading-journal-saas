-- 0027: account links (docs/design/rtm-all-accounts-import-plan.md, decision A1).
--
-- An import file can hold several of the trader's accounts at once: the Round Turn Monitor's all-accounts Export names
-- each row's NinjaTrader account ("LFE0000000000001"). A link says which Roundturn account that outside name goes into, so
-- the next file matches on its own, whatever the trader named the Roundturn account. A link is saved when an
-- all-accounts import uses it, and replaced when the trader points that name at another account.
--
-- One link per outside name and platform; several names may point at one account. Deleting the account deletes its
-- links.
--
-- Additive: one new table, so the running app works on the new schema before its deploy.

CREATE TABLE account_links (
    id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id           uuid NOT NULL DEFAULT app_user_id(),
    platform          text NOT NULL CHECK (platform IN ('round_turn_monitor')),
    external_name     text NOT NULL CHECK (length(btrim(external_name)) BETWEEN 1 AND 100),
    account_id        bigint NOT NULL,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, id),
    UNIQUE (user_id, platform, external_name),
    FOREIGN KEY (user_id, account_id) REFERENCES accounts (user_id, id) ON DELETE CASCADE
);
CREATE INDEX account_links_account ON account_links (user_id, account_id);

ALTER TABLE account_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON account_links USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON account_links TO app_rw;
