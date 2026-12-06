CREATE TABLE `chain_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`block_number` integer NOT NULL,
	`tx_hash` text NOT NULL,
	`log_index` integer NOT NULL,
	`address` text NOT NULL,
	`name` text NOT NULL,
	`args` text NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `chain_txs` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`kind` text NOT NULL,
	`account` text,
	`agent_id` text,
	`status` text NOT NULL,
	`hash` text,
	`request` text,
	`error` text,
	`gas_used` integer,
	`block_number` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `indexer_state` (
	`key` text PRIMARY KEY,
	`value` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `accounts` ADD `label` text;--> statement-breakpoint
ALTER TABLE `accounts` ADD `deploy_tx` text;--> statement-breakpoint
ALTER TABLE `accounts` ADD `deployed_at` integer;--> statement-breakpoint
ALTER TABLE `agents` ADD `ens_label` text DEFAULT 'trader' NOT NULL;--> statement-breakpoint
-- Agents made before this migration get distinct labels, so the unique index below holds.
UPDATE `agents` SET `ens_label` = 'trader-' || substr(`id`, 1, 8);--> statement-breakpoint
ALTER TABLE `agents` ADD `agent_node` text;--> statement-breakpoint
ALTER TABLE `agents` ADD `agent_public_key` text;--> statement-breakpoint
ALTER TABLE `agents` ADD `agent_secret` text;--> statement-breakpoint
ALTER TABLE `agents` ADD `live_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `agents_ens_label_idx` ON `agents` (`account`,`ens_label`);--> statement-breakpoint
CREATE UNIQUE INDEX `chain_events_log_idx` ON `chain_events` (`tx_hash`,`log_index`);--> statement-breakpoint
CREATE INDEX `chain_events_address_idx` ON `chain_events` (`address`,`id`);--> statement-breakpoint
CREATE INDEX `chain_txs_account_idx` ON `chain_txs` (`account`,`id`);--> statement-breakpoint
CREATE INDEX `chain_txs_status_idx` ON `chain_txs` (`status`);