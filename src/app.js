import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { compileRules } from './matcher.js';
import { createHandler } from './handler.js';

const configPath = process.env.CONFIG_PATH || fileURLToPath(new URL('../config.json', import.meta.url));
if (!existsSync(configPath)) {
  // config.json holds real member/channel IDs, so it is gitignored and each deployment makes its own.
  console.error(`No config at ${configPath}. Copy config.example.json to config.json and fill in real IDs (README step 5).`);
  process.exit(1);
}
const rules = compileRules(JSON.parse(readFileSync(configPath, 'utf8')));

if (!process.env.DISCORD_TOKEN) {
  console.error('Missing DISCORD_TOKEN. Copy .env.example to .env and fill it in (README step 3).');
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent, // privileged: enable it in the Developer Portal (README step 1)
  ],
});

// Optional safety net: ignore every server except this one.
const onlyGuild = process.env.DISCORD_GUILD_ID || null;

client.on(Events.MessageCreate, createHandler({ client, rules, onlyGuild }));

client.once(Events.ClientReady, (c) => {
  console.log(`Keyword bot ${c.user.tag} running with ${rules.length} rule(s) in ${c.guilds.cache.size} server(s).`);
});

await client.login(process.env.DISCORD_TOKEN);
