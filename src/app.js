import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { createHandler } from './handler.js';
import { createCommandHandler, registerCommands, registerGuildCommands } from './commands.js';
import { createStore } from './store.js';

if (!process.env.DISCORD_TOKEN) {
  console.error('Missing DISCORD_TOKEN. Copy .env.example to .env and fill it in (README step 3).');
  process.exit(1);
}

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

// Rules are managed in Discord with /alerts and saved to disk. config.json is optional:
// it only seeds the very first start, before any saved rules exist.
const configPath = process.env.CONFIG_PATH || here('../config.json');
const rulesPath = process.env.RULES_PATH || here('../data/rules.json');
const seedRules = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')).rules : [];
const store = createStore({ path: rulesPath, seedRules });

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent, // privileged: enable it in the Developer Portal (README step 1)
  ],
});

// Optional safety nets: ignore every server except this one; let one extra role use /alerts.
const onlyGuild = process.env.DISCORD_GUILD_ID || null;
const adminRoleId = process.env.ALERTS_ADMIN_ROLE_ID || null;

// store.compiled is read on every message, so /alerts edits take effect immediately.
client.on(Events.MessageCreate, createHandler({ client, rules: store.compiled, onlyGuild }));
client.on(Events.InteractionCreate, createCommandHandler({ store, onlyGuild, adminRoleId }));

// Invited to a new server while running: register /alerts there too.
client.on(Events.GuildCreate, async (guild) => {
  try {
    if (await registerGuildCommands(guild, onlyGuild)) console.log(`Joined "${guild.name}": /alerts registered.`);
  } catch (err) {
    console.error(`Could not register /alerts in "${guild.name}": ${err.message}`);
  }
});

client.once(Events.ClientReady, async (c) => {
  const servers = await registerCommands(c, onlyGuild);
  console.log(
    `Keyword bot ${c.user.tag} is running: ${store.compiled().length} rule(s) loaded from ${store.source}, ` +
      `/alerts registered in ${servers} server(s).`,
  );
  if (servers === 0) console.warn('The bot is not in any server yet. Use the invite link from README step 2.');
});

await client.login(process.env.DISCORD_TOKEN);
