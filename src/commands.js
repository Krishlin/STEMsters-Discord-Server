import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';

const WATCHABLE = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum];
const ALERTABLE = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

const nameOption = (o) =>
  o.setName('name').setDescription('Which rule').setRequired(true).setAutocomplete(true);

// The /alerts command. Discord shows pickers for channels, users and roles, so nobody
// has to copy IDs. Only people with Manage Server can see or use it by default.
export const alertsCommand = new SlashCommandBuilder()
  .setName('alerts')
  .setDescription('Manage keyword alert rules')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('add')
      .setDescription('Create a rule: watch for keywords and alert people')
      .addStringOption((o) => o.setName('name').setDescription('Short name for the rule').setRequired(true).setMaxLength(60))
      .addStringOption((o) =>
        o.setName('keywords').setDescription('Words or phrases, separated by commas: urgent, help needed').setRequired(true),
      )
      .addChannelOption((o) =>
        o.setName('watch_channel').setDescription('Only watch this channel (leave empty to watch all)').addChannelTypes(...WATCHABLE),
      )
      .addChannelOption((o) =>
        o.setName('alert_channel').setDescription('Post alerts in this channel').addChannelTypes(...ALERTABLE),
      )
      .addUserOption((o) => o.setName('dm_user').setDescription('DM this person'))
      .addRoleOption((o) => o.setName('ping_role').setDescription('Ping this role in the alert channel')),
  )
  .addSubcommand((s) => s.setName('list').setDescription('Show every rule'))
  .addSubcommand((s) => s.setName('remove').setDescription('Delete a rule').addStringOption(nameOption))
  .addSubcommand((s) =>
    s
      .setName('keywords')
      .setDescription('Add or remove keywords on a rule')
      .addStringOption(nameOption)
      .addStringOption((o) => o.setName('add').setDescription('Keywords to add, separated by commas'))
      .addStringOption((o) => o.setName('remove').setDescription('Keywords to remove, separated by commas')),
  )
  .addSubcommand((s) =>
    s
      .setName('dm')
      .setDescription('Add or remove a person who gets a DM for a rule')
      .addStringOption(nameOption)
      .addUserOption((o) => o.setName('add').setDescription('Person to start DMing'))
      .addUserOption((o) => o.setName('remove').setDescription('Person to stop DMing')),
  )
  .addSubcommand((s) =>
    s
      .setName('watch')
      .setDescription('Add or remove a channel a rule watches (none left = watches all channels)')
      .addStringOption(nameOption)
      .addChannelOption((o) => o.setName('add').setDescription('Channel to start watching').addChannelTypes(...WATCHABLE))
      .addChannelOption((o) => o.setName('remove').setDescription('Channel to stop watching').addChannelTypes(...WATCHABLE)),
  );

export const commandDefinitions = [alertsCommand.toJSON()];

const parseList = (text) => [...new Set((text || '').split(',').map((s) => s.trim()).filter(Boolean))];

const findRule = (rules, name) => {
  const rule = rules.find((r) => r.name?.trim().toLowerCase() === name.trim().toLowerCase());
  if (!rule) throw new Error(`No rule named "${name}". Use /alerts list to see them.`);
  return rule;
};

const mentions = (ids, prefix) => ids.map((id) => `<${prefix}${id}>`).join(' ');

export function describeRule(rule) {
  const where = rule.channels?.length ? mentions(rule.channels, '#') : 'all channels';
  const lines = [
    `**${rule.name}**`,
    `• Keywords: ${rule.keywords.map((k) => `\`${k}\``).join(', ')}`,
    `• Watches: ${where}`,
  ];
  if (rule.alertChannel) {
    const pings = [mentions(rule.pingRoles || [], '@&'), mentions(rule.pingUsers || [], '@')].filter(Boolean).join(' ');
    lines.push(`• Posts in: <#${rule.alertChannel}>${pings ? ` (pings ${pings})` : ''}`);
  }
  if (rule.dm?.length) lines.push(`• DMs: ${mentions(rule.dm, '@')}`);
  return lines.join('\n');
}

function run(sub, o, store) {
  switch (sub) {
    case 'add': {
      const name = o.getString('name', true).trim();
      const keywords = parseList(o.getString('keywords', true));
      if (keywords.length === 0) throw new Error('Give at least one keyword.');
      const watch = o.getChannel('watch_channel');
      const alertCh = o.getChannel('alert_channel');
      const dmUser = o.getUser('dm_user');
      const role = o.getRole('ping_role');
      if (!alertCh && !dmUser) throw new Error('Pick an alert_channel and/or a dm_user so someone actually gets notified.');
      if (role && !alertCh) throw new Error('ping_role needs an alert_channel to ping in.');
      const rule = {
        name,
        keywords,
        channels: watch ? [watch.id] : [],
        dm: dmUser ? [dmUser.id] : [],
        ...(alertCh ? { alertChannel: alertCh.id } : {}),
        pingRoles: role ? [role.id] : [],
        pingUsers: [],
      };
      store.mutate((rules) => {
        if (rules.some((r) => r.name?.trim().toLowerCase() === name.toLowerCase())) {
          throw new Error(`A rule named "${name}" already exists. Pick another name or use /alerts keywords, dm or watch to edit it.`);
        }
        rules.push(rule);
      });
      return `✅ Rule added and live now:\n${describeRule(rule)}`;
    }

    case 'list': {
      const rules = store.list();
      if (rules.length === 0) return 'No rules yet. Create one with `/alerts add`.';
      return rules.map(describeRule).join('\n\n');
    }

    case 'remove': {
      const name = o.getString('name', true);
      store.mutate((rules) => {
        const rule = findRule(rules, name);
        rules.splice(rules.indexOf(rule), 1);
      });
      return `🗑️ Removed rule **${name.trim()}**.`;
    }

    case 'keywords': {
      const name = o.getString('name', true);
      const add = parseList(o.getString('add'));
      const remove = parseList(o.getString('remove')).map((k) => k.toLowerCase());
      if (add.length + remove.length === 0) throw new Error('Fill in add and/or remove.');
      return store.mutate((rules) => {
        const rule = findRule(rules, name);
        const kept = rule.keywords.filter((k) => !remove.includes(k.toLowerCase()));
        rule.keywords = [...new Set([...kept, ...add])];
        return `✏️ Updated:\n${describeRule(rule)}`;
      });
    }

    case 'dm': {
      const name = o.getString('name', true);
      const add = o.getUser('add');
      const remove = o.getUser('remove');
      if (!add && !remove) throw new Error('Pick a person to add and/or remove.');
      return store.mutate((rules) => {
        const rule = findRule(rules, name);
        rule.dm = (rule.dm || []).filter((id) => id !== remove?.id);
        if (add && !rule.dm.includes(add.id)) rule.dm.push(add.id);
        return `✏️ Updated:\n${describeRule(rule)}`;
      });
    }

    case 'watch': {
      const name = o.getString('name', true);
      const add = o.getChannel('add');
      const remove = o.getChannel('remove');
      if (!add && !remove) throw new Error('Pick a channel to add and/or remove.');
      return store.mutate((rules) => {
        const rule = findRule(rules, name);
        rule.channels = (rule.channels || []).filter((id) => id !== remove?.id);
        if (add && !rule.channels.includes(add.id)) rule.channels.push(add.id);
        return `✏️ Updated:\n${describeRule(rule)}`;
      });
    }

    default:
      throw new Error(`Unknown subcommand ${sub}`);
  }
}

// Builds the interactionCreate handler for /alerts.
// adminRoleId (optional) also lets members with that role use the command, in addition to
// anyone with Manage Server. Discord already hides the command from everyone else.
export function createCommandHandler({ store, onlyGuild = null, adminRoleId = null }) {
  const allowed = (i) =>
    Boolean(i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) ||
    Boolean(adminRoleId && i.member?.roles?.cache?.has?.(adminRoleId));

  return async function onInteraction(interaction) {
    if (interaction.commandName !== 'alerts') return;
    if (!interaction.guildId || (onlyGuild && interaction.guildId !== onlyGuild)) return;

    if (interaction.isAutocomplete()) {
      const typed = String(interaction.options.getFocused() || '').toLowerCase();
      const choices = store
        .list()
        .map((r) => r.name)
        .filter((n) => n && n.toLowerCase().includes(typed))
        .slice(0, 25)
        .map((n) => ({ name: n, value: n }));
      await interaction.respond(choices);
      return;
    }
    if (!interaction.isChatInputCommand()) return;

    let content;
    if (!allowed(interaction)) {
      content = '🔒 You need the Manage Server permission to change alert rules.';
    } else {
      try {
        content = run(interaction.options.getSubcommand(), interaction.options, store);
      } catch (err) {
        content = `❌ ${err.message}`;
      }
    }
    // Ephemeral = only the person who ran the command sees the reply. No pings from names or keywords.
    await interaction.reply({
      content: content.slice(0, 2000),
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  };
}

// Registers /alerts in each server so it shows up instantly (global commands can take up to an hour).
export async function registerCommands(client, onlyGuild = null) {
  const guilds = [...client.guilds.cache.values()].filter((g) => !onlyGuild || g.id === onlyGuild);
  for (const guild of guilds) {
    await guild.commands.set(commandDefinitions);
  }
  return guilds.length;
}

// Same, for one server. Used when the bot is invited to a new server while it is running,
// so /alerts appears right away instead of after the next restart.
export async function registerGuildCommands(guild, onlyGuild = null) {
  if (onlyGuild && guild.id !== onlyGuild) return false;
  await guild.commands.set(commandDefinitions);
  return true;
}
