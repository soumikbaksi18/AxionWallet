CREATE TABLE `accounts` (
	`address` text PRIMARY KEY,
	`public_key` text NOT NULL UNIQUE,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `agents` (
	`id` text PRIMARY KEY,
	`account` text NOT NULL,
	`name` text NOT NULL,
	`status` text NOT NULL,
	`mode` text NOT NULL,
	`timeframe` text NOT NULL,
	`config` text NOT NULL,
	`model` text NOT NULL,
	`plan` text,
	`state` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT `fk_agents_account_accounts_address_fk` FOREIGN KEY (`account`) REFERENCES `accounts`(`address`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `auth_challenges` (
	`nonce` text PRIMARY KEY,
	`payload` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer
);
--> statement-breakpoint
CREATE TABLE `decisions` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`agent_id` text NOT NULL,
	`at` integer NOT NULL,
	`kind` text NOT NULL,
	`verdict` text NOT NULL,
	`code` text,
	`summary` text NOT NULL,
	`rationale` text,
	`rationale_hash` text,
	`data` text,
	CONSTRAINT `fk_decisions_agent_id_agents_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `llm_keys` (
	`id` text PRIMARY KEY,
	`account` text NOT NULL,
	`provider` text NOT NULL,
	`label` text NOT NULL,
	`model` text NOT NULL,
	`base_url` text NOT NULL,
	`secret` text NOT NULL,
	`hint` text NOT NULL,
	`last_checked_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT `fk_llm_keys_account_accounts_address_fk` FOREIGN KEY (`account`) REFERENCES `accounts`(`address`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `llm_usage` (
	`account` text NOT NULL,
	`day` text NOT NULL,
	`calls` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `llm_usage_pk` PRIMARY KEY(`account`, `day`)
);
--> statement-breakpoint
CREATE TABLE `positions` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`agent_id` text NOT NULL,
	`opened_at` integer NOT NULL,
	`entry_price` real NOT NULL,
	`qty` real NOT NULL,
	`cost_usd` real NOT NULL,
	`stop` real NOT NULL,
	`take_profit` real NOT NULL,
	`closed_at` integer,
	`exit_price` real,
	`proceeds_usd` real,
	`pnl_usd` real,
	`exit_reason` text,
	CONSTRAINT `fk_positions_agent_id_agents_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `agents_account_idx` ON `agents` (`account`,`name`);--> statement-breakpoint
CREATE INDEX `decisions_agent_idx` ON `decisions` (`agent_id`,`id`);--> statement-breakpoint
CREATE INDEX `llm_keys_account_idx` ON `llm_keys` (`account`);--> statement-breakpoint
CREATE INDEX `positions_agent_idx` ON `positions` (`agent_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `positions_one_open_idx` ON `positions` (`agent_id`) WHERE closed_at is null;