const {
  Client,
  GatewayIntentBits,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  EmbedBuilder,
  Events,
  SlashCommandBuilder,
  REST,
  Routes,
  PermissionsBitField,
  ChannelType,
  AttachmentBuilder,
  RoleSelectMenuBuilder
} = require('discord.js');

// ⚠️ Bot sử dụng Process Environment Variable TOKEN
const TOKEN = process.env.TOKEN || 'YOUR_BOT_TOKEN_HERE';

const BANNER_IMAGE = 'https://i.giphy.com/media/v1.Y2lkPTc5MGI3NjExM3Z2eDFwZXRyNWJ1aGhybnMwbWN5OHAwMmdtbHJvMHFvMm5mMnF0dyZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/L2XhHcmM55533fYnmA/giphy.gif';

// Danh sách môn phái
const CLASSES = [
  { id: 'culinh', name: 'Cửu Linh', emoji: '1540995232848420926' },
  { id: 'thantuong', name: 'Thần Tương', emoji: '1540995230877097984' },
  { id: 'thiety', name: 'Thiết Y', emoji: '1540995240691896431' },
  { id: 'toaimong', name: 'Toái Mộng', emoji: '1540995237084798986' },
  { id: 'longngam', name: 'Long Ngâm', emoji: '1540995228448723025' },
  { id: 'tovan', name: 'Tố Vấn', emoji: '1540995234840846437' },
  { id: 'huyetha', name: 'Huyết Hà', emoji: '1540995238909321327' },
  { id: 'huyenco', name: 'Huyền Cơ', emoji: '1562460021177065582' }
];

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    // ⚠️ Cần bật "Server Members Intent" trong Discord Developer Portal để check/nhắc vote đầy đủ nhất
    GatewayIntentBits.GuildMembers
  ]
});

const activeSessions = new Map();
// Cache thời điểm fetch members theo guild để tránh spam API / bị treo
const memberFetchTimestamps = new Map();
const MEMBER_CACHE_TTL_MS = 30 * 1000;

process.on('unhandledRejection', (error) => console.error('Hệ thống bắt Unhandled Rejection:', error));
process.on('uncaughtException', (error) => console.error('Hệ thống bắt Uncaught Exception:', error));

// ===== CÁC HÀM HỖ TRỢ =====

function buildSessionJSON(session) {
  const jsonOutput = {
    session_id: session.id,
    title: session.title,
    created_by: session.creatorId,
    created_at: session.id ? new Date(Number(session.id)).toISOString() : new Date().toISOString(),
    is_open: session.isOpen,
    expires_at: session.expiresAt ? new Date(session.expiresAt).toISOString() : null,
    members: session.members || {},
    busy_list: session.busyList || []
  };
  return JSON.stringify(jsonOutput, null, 2);
}

function createJSONAttachment(session) {
  const jsonString = buildSessionJSON(session);
  return new AttachmentBuilder(Buffer.from(jsonString, 'utf-8'), {
    name: `vote_scrim_${session.id || Date.now()}.json`
  });
}

function getEmojiString(emoji) {
  if (!emoji) return '⚔️';
  return /^\d+$/.test(emoji) ? `<:custom:${emoji}>` : emoji;
}

function getVotedCounts(session) {
  let attending = 0;
  CLASSES.forEach(c => {
    attending += (session.members?.[c.id]?.length || 0);
  });
  const busy = session.busyList?.length || 0;
  return { attending, busy, totalVoted: attending + busy };
}

function getVotedUserIds(session) {
  const ids = new Set();
  CLASSES.forEach(c => {
    (session.members?.[c.id] || []).forEach(m => ids.add(m.userId));
  });
  (session.busyList || []).forEach(b => ids.add(b.userId));
  return ids;
}

function hasAdminPermission(interaction, session) {
  const isOwner = session.creatorId === interaction.user.id;
  const isServerOwner = interaction.guild?.ownerId === interaction.user.id;
  const isAdmin = interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator);
  const hasManagerRole = interaction.member?.roles?.cache.some(r =>
    ['điều phối', 'quản lý', 'quản lí', 'dieu phoi', 'quan ly'].includes(r.name.toLowerCase())
  );
  return Boolean(isOwner || isServerOwner || isAdmin || hasManagerRole);
}

function makeProgressBar(current, total, size = 12) {
  if (!total || total <= 0) return '░'.repeat(size);
  const ratio = Math.max(0, Math.min(1, current / total));
  const filled = Math.round(ratio * size);
  return '█'.repeat(filled) + '░'.repeat(size - filled);
}

function truncateFieldLines(lines, maxChars = 1000) {
  if (!lines || lines.length === 0) return '*Chưa có ai*';
  const out = [];
  let len = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const remaining = lines.length - i;
    const suffix = `\n*... và ${remaining} người nữa*`;
    if (len + line.length + 1 > maxChars - (i < lines.length - 1 ? suffix.length : 0)) {
      out.push(`*... và ${remaining} người nữa*`);
      break;
    }
    out.push(line);
    len += line.length + 1;
  }
  return out.join('\n') || '*Chưa có ai*';
}

function chunkMentions(userIds, maxChars = 1600) {
  const chunks = [];
  let current = '';
  for (const id of userIds) {
    const tag = `<@${id}>`;
    if (current.length + tag.length + 1 > maxChars) {
      if (current.trim()) chunks.push(current.trim());
      current = tag;
    } else {
      current += (current ? ' ' : '') + tag;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

// Fetch thành viên an toàn với timeout, tuyệt đối KHÔNG gây treo bot
async function safeGetGuildMembers(guild, targetRoleId = null) {
  let fetchWarning = null;
  const lastFetch = memberFetchTimestamps.get(guild.id) || 0;
  const shouldFetch = Date.now() - lastFetch > MEMBER_CACHE_TTL_MS;

  if (shouldFetch) {
    try {
      const fetchPromise = guild.members.fetch();
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('FETCH_TIMEOUT')), 5000)
      );
      await Promise.race([fetchPromise, timeoutPromise]);
      memberFetchTimestamps.set(guild.id, Date.now());
    } catch (err) {
      fetchWarning =
        err.message === 'FETCH_TIMEOUT'
          ? '⚠️ Tải danh sách thành viên quá 5 giây nên bot tạm dùng bộ nhớ đệm (cache) để tránh treo.'
          : '⚠️ Không thể tải đầy đủ danh sách thành viên (hãy kiểm tra đã bật **Server Members Intent** trong Discord Developer Portal chưa). Bot đang dùng dữ liệu cache hiện có.';
    }
  }

  let members = [...guild.members.cache.values()].filter(m => !m.user.bot);
  if (targetRoleId) {
    members = members.filter(m => m.roles.cache.has(targetRoleId));
  }

  return { members, fetchWarning };
}

// Lấy tin nhắn bảng gốc an toàn
async function fetchSessionMessage(session) {
  if (!session?.channelId || !session?.messageId) return null;
  try {
    const channel = await client.channels.fetch(session.channelId);
    if (!channel || !channel.messages) return null;
    return await channel.messages.fetch(session.messageId);
  } catch (err) {
    return null;
  }
}

// ===== GIAO DIỆN EMBED & MENU =====

function buildEmbed(session) {
  const { attending, busy, totalVoted } = getVotedCounts(session);
  const statusBadge = session.isOpen ? '🟢 **ĐANG MỞ BÁO DANH**' : '🔴 **ĐÃ ĐÓNG BÁO DANH**';
  const timeText = session.expiresAt
    ? `<t:${Math.floor(session.expiresAt / 1000)}:R>`
    : 'Không giới hạn';
  const roleText = session.targetRoleId ? `<@&${session.targetRoleId}>` : 'Toàn server';

  const embed = new EmbedBuilder()
    .setAuthor({ name: 'HỆ THỐNG ĐIỂM DANH BANG CHIẾN' })
    .setTitle(`⚔️ ${session.title}`)
    .setThumbnail(BANNER_IMAGE)
    .setColor(session.isOpen ? '#2B90FF' : '#ED4245')
    .setDescription(
      `Chọn **môn phái** bên dưới để điểm danh hoặc bấm **Báo Bận** nếu không tham gia được.\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━`
    )
    .addFields(
      { name: '📌 Trạng thái', value: statusBadge, inline: true },
      { name: '⏳ Thời hạn', value: timeText, inline: true },
      { name: '🎯 Phạm vi', value: roleText, inline: true },
      {
        name: `📊 Thống kê nhanh`,
        value: `✅ Tham gia: **${attending}**  •  ⏳ Báo bận: **${busy}**  •  📝 Đã phản hồi: **${totalVoted}**`,
        inline: false
      }
    );

  if (session.busyList?.length > 0) {
    const busyLines = session.busyList.map(
      (b, i) => `${i + 1}. <@${b.userId}> • **${b.ingame}** — *${b.reason}*`
    );
    embed.addFields({
      name: `⏳ Danh sách Báo Bận (${session.busyList.length})`,
      value: truncateFieldLines(busyLines, 1000),
      inline: false
    });
  }

  // Divider nhẹ trước danh sách môn phái
  embed.addFields({ name: '⚔️ Quân số theo Môn Phái', value: '\u200b', inline: false });

  CLASSES.forEach(c => {
    const list = session.members?.[c.id] || [];
    const lines = list.map((m, i) => `${i + 1}. <@${m.userId}> (${m.name})`);
    embed.addFields({
      name: `${getEmojiString(c.emoji)} ${c.name} (${list.length})`,
      value: truncateFieldLines(lines, 1000),
      inline: true
    });
  });

  embed.setFooter({
    text: `Cập nhật lúc ${new Date().toLocaleTimeString('vi-VN')} • Bấm Quản Lý để kiểm tra & nhắc vote`
  });

  return embed;
}

function buildSummaryEmbed(session) {
  const { attending, busy, totalVoted } = getVotedCounts(session);

  const embed = new EmbedBuilder()
    .setAuthor({ name: 'BÁO CÁO KẾT THÚC PHIÊN' })
    .setTitle(`📊 TỔNG KẾT ĐIỂM DANH: ${session.title}`)
    .setThumbnail(BANNER_IMAGE)
    .setColor('#57F287')
    .setDescription(
      `🔒 **Phiên điểm danh đã chính thức khép lại!**\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━`
    )
    .addFields(
      { name: '👥 Tham gia', value: `**${attending}** thành viên`, inline: true },
      { name: '⏳ Báo bận', value: `**${busy}** thành viên`, inline: true },
      { name: '📝 Tổng phản hồi', value: `**${totalVoted}** thành viên`, inline: true }
    );

  const classSummaryText = CLASSES.map(c => {
    const count = session.members?.[c.id]?.length || 0;
    return `${getEmojiString(c.emoji)} **${c.name}**: \`${count}\` đệ tử`;
  }).join('\n');

  embed.addFields({
    name: '⚔️ Phân chia lực lượng môn phái',
    value: classSummaryText,
    inline: false
  });

  if (session.busyList?.length > 0) {
    const busyLines = session.busyList.map(
      (b, i) => `${i + 1}. <@${b.userId}> (**${b.ingame}**) — *${b.reason}*`
    );
    embed.addFields({
      name: '📝 Danh sách báo bận chi tiết',
      value: truncateFieldLines(busyLines, 1000),
      inline: false
    });
  }

  embed.setFooter({ text: `Hoàn tất tổng kết lúc ${new Date().toLocaleTimeString('vi-VN')}` });
  return embed;
}

function buildAdminPanel(session) {
  const { attending, busy, totalVoted } = getVotedCounts(session);
  const roleDisplay = session.targetRoleId
    ? `<@&${session.targetRoleId}>`
    : 'Toàn server (trừ Bot)';

  const embed = new EmbedBuilder()
    .setTitle(`🛠️ Bảng Điều Khiển: ${session.title}`)
    .setColor('#5865F2')
    .setDescription(
      `Quản lý phiên điểm danh, kiểm tra danh sách vote và nhắc nhở thành viên chưa phản hồi.\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━`
    )
    .addFields(
      { name: '📌 Trạng thái', value: session.isOpen ? '🟢 Đang mở' : '🔴 Đã đóng', inline: true },
      { name: '📊 Phản hồi', value: `**${totalVoted}** (${attending} tham gia / ${busy} bận)`, inline: true },
      { name: '🎯 Role lọc vote', value: roleDisplay, inline: false }
    )
    .setFooter({ text: 'Mẹo: Chọn Role bên dưới để chỉ kiểm tra & nhắc đúng thành viên Bang.' });

  const adminButtons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`adm_check_${session.messageId}`)
      .setLabel('Kiểm Tra Vote')
      .setEmoji('📋')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`adm_remind_${session.messageId}`)
      .setLabel('Nhắc Vote')
      .setEmoji('📣')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`adm_edit_${session.messageId}`)
      .setLabel('Đổi Tên')
      .setEmoji('✏️')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`adm_export_${session.messageId}`)
      .setLabel('Xuất JSON')
      .setEmoji('📄')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`adm_close_${session.messageId}`)
      .setLabel('Đóng Phiên')
      .setEmoji('🛑')
      .setStyle(ButtonStyle.Danger)
  );

  const roleSelectRow = new ActionRowBuilder().addComponents(
    new RoleSelectMenuBuilder()
      .setCustomId(`adm_role_${session.messageId}`)
      .setPlaceholder('🎯 Chọn Role cần kiểm tra / nhắc vote (tùy chọn)')
      .setMinValues(0)
      .setMaxValues(1)
  );

  return { embeds: [embed], components: [adminButtons, roleSelectRow] };
}

function buildComponents(isOpen = true) {
  const rows = [];
  let currentRow = new ActionRowBuilder();

  CLASSES.forEach((c, idx) => {
    if (idx > 0 && idx % 4 === 0) {
      rows.push(currentRow);
      currentRow = new ActionRowBuilder();
    }
    currentRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`c_${c.id}`)
        .setLabel(c.name)
        .setEmoji(c.emoji || '⚔️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!isOpen)
    );
  });

  if (currentRow.components.length > 0) rows.push(currentRow);

  // Hàng hành động phụ (giữ nguyên toàn bộ nút)
  rows.push(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('a_busy')
        .setLabel('Báo Bận')
        .setEmoji('⏳')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(!isOpen),
      new ButtonBuilder()
        .setCustomId('a_cancelbusy')
        .setLabel('Hủy Bận')
        .setEmoji('🗑️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!isOpen),
      new ButtonBuilder()
        .setCustomId('a_cancel')
        .setLabel('Hủy ĐK')
        .setEmoji('❌')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(!isOpen)
    )
  );

  // Hàng quản trị
  rows.push(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('a_admin')
        .setLabel('Quản Lý & Kiểm Tra Vote')
        .setEmoji('🛠️')
        .setStyle(ButtonStyle.Success)
    )
  );

  return rows;
}

// ===== SỰ KIỆN KHỞI ĐỘNG =====

client.on(Events.ClientReady, async () => {
  console.log(`🤖 Bot đã khởi động với tên: ${client.user.tag}`);
  const rest = new REST({ version: '10' }).setToken(TOKEN);

  try {
    await rest.put(Routes.applicationCommands(client.application.id), {
      body: [
        new SlashCommandBuilder()
          .setName('tao-phien')
          .setDescription('Tạo phiên điểm danh Bang chiến')
          .addStringOption(opt =>
            opt.setName('ten').setDescription('Tên phiên điểm danh').setRequired(true)
          )
          .addNumberOption(opt =>
            opt.setName('gio').setDescription('Thời gian mở (giờ)').setRequired(false)
          )
          .addChannelOption(opt =>
            opt
              .setName('kenh')
              .setDescription('Kênh gửi bảng')
              .addChannelTypes(ChannelType.GuildText)
              .setRequired(false)
          )
          .addRoleOption(opt =>
            opt
              .setName('role')
              .setDescription('Role cần kiểm tra & nhắc vote (để trống = toàn server)')
              .setRequired(false)
          )
      ]
    });
    console.log('✅ Đã cập nhật xong hệ thống Slash Command!');
  } catch (e) {
    console.error('Lỗi đăng ký Slash Command:', e);
  }
});

// ===== XỬ LÝ TƯƠNG TÁC =====

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    // 1. SLASH COMMANDS
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === 'tao-phien') {
        const title = interaction.options.getString('ten');
        const hours = interaction.options.getNumber('gio');
        const channel = interaction.options.getChannel('kenh') || interaction.channel;
        const targetRole = interaction.options.getRole('role');

        await interaction.deferReply({ ephemeral: true });

        const expiresAt = hours ? Date.now() + hours * 3600 * 1000 : null;
        const session = {
          id: Date.now().toString(),
          creatorId: interaction.user.id,
          channelId: channel.id,
          title,
          isOpen: true,
          expiresAt,
          targetRoleId: targetRole ? targetRole.id : null,
          members: {},
          busyList: []
        };
        CLASSES.forEach(c => (session.members[c.id] = []));

        const sentMsg = await channel.send({
          embeds: [buildEmbed(session)],
          components: buildComponents(true)
        });

        session.messageId = sentMsg.id;
        activeSessions.set(sentMsg.id, session);

        await interaction.editReply({
          content: `✅ Đã tạo bảng điểm danh thành công tại <#${channel.id}>!${targetRole ? `\n🎯 Phạm vi kiểm tra vote: <@&${targetRole.id}>` : ''}`
        });

        if (expiresAt) {
          setTimeout(async () => {
            if (session.isOpen) {
              session.isOpen = false;
              try {
                const msg = await channel.messages.fetch(sentMsg.id);
                if (msg) {
                  await msg.edit({
                    content: '⏰ **Phiên điểm danh đã tự động ĐÓNG!**',
                    embeds: [buildEmbed(session)],
                    components: buildComponents(false)
                  });
                  const jsonAttachment = createJSONAttachment(session);
                  await channel.send({
                    content: '📄 **Dữ liệu điểm danh dạng JSON:**',
                    embeds: [buildSummaryEmbed(session)],
                    files: [jsonAttachment]
                  });
                }
              } catch (err) {
                console.error('Lỗi tự động đóng phiên:', err);
              }
            }
          }, hours * 3600 * 1000);
        }
        return;
      }
    }

    // 2. ROLE SELECT MENU (TRONG BẢNG QUẢN LÝ)
    if (interaction.isRoleSelectMenu() && interaction.customId.startsWith('adm_role_')) {
      const targetMsgId = interaction.customId.replace('adm_role_', '');
      const session = activeSessions.get(targetMsgId);

      await interaction.deferUpdate().catch(() => {});
      if (!session) {
        return await interaction.followUp({
          content: '⚠️ Dữ liệu phiên không tồn tại trên bộ nhớ tạm!',
          ephemeral: true
        });
      }
      if (!hasAdminPermission(interaction, session)) {
        return await interaction.followUp({
          content: '🚫 Bạn không có quyền thay đổi cài đặt phiên này!',
          ephemeral: true
        });
      }

      session.targetRoleId = interaction.values[0] || null;

      // Cập nhật lại panel quản lý và bảng gốc
      await interaction.editReply(buildAdminPanel(session)).catch(() => {});
      const boardMsg = await fetchSessionMessage(session);
      if (boardMsg) {
        await boardMsg.edit({ embeds: [buildEmbed(session)] }).catch(() => {});
      }

      return await interaction.followUp({
        content: session.targetRoleId
          ? `🎯 Đã đặt phạm vi kiểm tra & nhắc vote theo role: <@&${session.targetRoleId}>`
          : '🎯 Đã đặt lại phạm vi kiểm tra & nhắc vote: **Toàn server (trừ Bot)**',
        ephemeral: true
      });
    }

    // 3. BUTTON & MODAL
    if (interaction.isButton() || interaction.isModalSubmit()) {
      const customId = interaction.customId;

      // ---- MỞ BẢNG QUẢN LÝ ----
      if (interaction.isButton() && customId === 'a_admin') {
        await interaction.deferReply({ ephemeral: true }).catch(() => {});
        const session = activeSessions.get(interaction.message?.id);

        if (!session) {
          return await interaction.editReply({
            content: '⚠️ Dữ liệu phiên không tồn tại trên bộ nhớ tạm!'
          });
        }

        if (!hasAdminPermission(interaction, session)) {
          return await interaction.editReply({
            content:
              '🚫 **Chỉ Chủ Server, Người Tạo Phiên, Điều Phối hoặc Quản Lý mới có thể mở menu này!**'
          });
        }

        return await interaction.editReply(buildAdminPanel(session));
      }

      // ---- KIỂM TRA AI ĐÃ VOTE / CHƯA VOTE ----
      if (interaction.isButton() && customId.startsWith('adm_check_')) {
        await interaction.deferReply({ ephemeral: true }).catch(() => {});
        const targetMsgId = customId.replace('adm_check_', '');
        const session = activeSessions.get(targetMsgId);

        if (!session) {
          return await interaction.editReply({ content: '⚠️ Không tìm thấy dữ liệu phiên này!' });
        }
        if (!hasAdminPermission(interaction, session)) {
          return await interaction.editReply({ content: '🚫 Bạn không có quyền thực hiện thao tác này!' });
        }

        const { members, fetchWarning } = await safeGetGuildMembers(
          interaction.guild,
          session.targetRoleId
        );
        const votedIds = getVotedUserIds(session);

        const votedList = members.filter(m => votedIds.has(m.id));
        const unvotedList = members.filter(m => !votedIds.has(m.id));
        const totalTarget = members.length;
        const percent = totalTarget > 0 ? Math.round((votedList.length / totalTarget) * 100) : 0;

        const checkEmbed = new EmbedBuilder()
          .setTitle(`📋 KIỂM TRA VOTE: ${session.title}`)
          .setColor('#FEE75C')
          .setDescription(
            `🎯 Phạm vi: ${session.targetRoleId ? `<@&${session.targetRoleId}>` : 'Toàn server (trừ Bot)'}\n` +
            `📈 Tiến độ: \`${makeProgressBar(votedList.length, totalTarget)}\` **${percent}%** (${votedList.length}/${totalTarget})\n` +
            (fetchWarning ? `\n${fetchWarning}\n` : '') +
            `━━━━━━━━━━━━━━━━━━━━━━━━━━━━`
          )
          .addFields(
            {
              name: `✅ Đã vote / báo bận (${votedList.length})`,
              value: truncateFieldLines(votedList.map((m, i) => `${i + 1}. <@${m.id}>`), 1000),
              inline: true
            },
            {
              name: `⏳ Chưa vote (${unvotedList.length})`,
              value: truncateFieldLines(unvotedList.map((m, i) => `${i + 1}. <@${m.id}>`), 1000),
              inline: true
            }
          )
          .setFooter({ text: `Kiểm tra lúc ${new Date().toLocaleTimeString('vi-VN')}` });

        const files = [];
        // Nếu danh sách quá dài (> 35 người), đính kèm thêm file .txt để không sót tên nào
        if (votedList.length > 35 || unvotedList.length > 35) {
          const reportText = [
            `BÁO CÁO KIỂM TRA VOTE: ${session.title}`,
            `Tiến độ: ${votedList.length}/${totalTarget} (${percent}%)`,
            ``,
            `=== ĐÃ VOTE (${votedList.length}) ===`,
            ...votedList.map((m, i) => `${i + 1}. ${m.user.tag} (${m.displayName})`),
            ``,
            `=== CHƯA VOTE (${unvotedList.length}) ===`,
            ...unvotedList.map((m, i) => `${i + 1}. ${m.user.tag} (${m.displayName})`)
          ].join('\n');

          files.push(
            new AttachmentBuilder(Buffer.from(reportText, 'utf-8'), {
              name: `kiem_tra_vote_${session.id}.txt`
            })
          );
        }

        return await interaction.editReply({ embeds: [checkEmbed], files });
      }

      // ---- MỞ MODAL NHẮC VOTE KÈM TIN NHẮN TÙY CHỈNH ----
      if (interaction.isButton() && customId.startsWith('adm_remind_')) {
        const targetMsgId = customId.replace('adm_remind_', '');
        const session = activeSessions.get(targetMsgId);

        if (!session) {
          return await interaction.reply({
            content: '⚠️ Không tìm thấy dữ liệu phiên này!',
            ephemeral: true
          });
        }
        if (!hasAdminPermission(interaction, session)) {
          return await interaction.reply({
            content: '🚫 Bạn không có quyền thực hiện thao tác này!',
            ephemeral: true
          });
        }

        const modal = new ModalBuilder()
          .setCustomId(`modal_remind_${targetMsgId}`)
          .setTitle('Nhắc Vote Thành Viên Chưa Điểm Danh')
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('remind_message')
                .setLabel('Nội dung tin nhắn nhắc nhở')
                .setPlaceholder('VD: Mọi người vào điểm danh Bang chiến gấp nhé!')
                .setValue(`Mọi người nhanh tay vào điểm danh **${session.title}** nhé!`.slice(0, 100))
                .setStyle(TextInputStyle.Paragraph)
                .setRequired(true)
            )
          );
        return await interaction.showModal(modal);
      }

      // ---- XỬ LÝ GỬI NHẮC VOTE ----
      if (interaction.isModalSubmit() && customId.startsWith('modal_remind_')) {
        await interaction.deferReply({ ephemeral: true }).catch(() => {});
        const targetMsgId = customId.replace('modal_remind_', '');
        const session = activeSessions.get(targetMsgId);

        if (!session) {
          return await interaction.editReply({ content: '⚠️ Không tìm thấy dữ liệu phiên này!' });
        }
        if (!hasAdminPermission(interaction, session)) {
          return await interaction.editReply({ content: '🚫 Bạn không có quyền thực hiện thao tác này!' });
        }

        const customMsg = interaction.fields.getTextInputValue('remind_message').trim();
        const { members, fetchWarning } = await safeGetGuildMembers(
          interaction.guild,
          session.targetRoleId
        );
        const votedIds = getVotedUserIds(session);
        const unvotedIds = members.filter(m => !votedIds.has(m.id)).map(m => m.id);

        if (unvotedIds.length === 0) {
          return await interaction.editReply({
            content: `🎉 **Tuyệt vời!** Tất cả thành viên trong phạm vi đã vote/báo bận hết rồi!${fetchWarning ? `\n${fetchWarning}` : ''}`
          });
        }

        // Gửi vào đúng kênh chứa bảng điểm danh
        let targetChannel = interaction.channel;
        try {
          if (session.channelId) {
            targetChannel = await client.channels.fetch(session.channelId);
          }
        } catch (e) {}

        const boardLink = session.channelId && session.messageId
          ? `\n🔗 [Bấm vào đây để tới bảng điểm danh](https://discord.com/channels/${interaction.guildId}/${session.channelId}/${session.messageId})`
          : '';

        const headerEmbed = new EmbedBuilder()
          .setTitle(`📣 NHẮC NHỞ ĐIỂM DANH: ${session.title}`)
          .setColor('#FFA500')
          .setDescription(
            `${customMsg}\n` +
            `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
            `⏳ Hiện còn **${unvotedIds.length}** thành viên chưa phản hồi.${boardLink}`
          )
          .setFooter({ text: `Gửi bởi ${interaction.user.tag}` });

        const mentionChunks = chunkMentions(unvotedIds, 1600);

        try {
          // Tin đầu gửi kèm Embed + đợt tag đầu tiên
          await targetChannel.send({
            content: `🔔 ${mentionChunks[0]}`,
            embeds: [headerEmbed],
            allowedMentions: { users: unvotedIds.slice(0, 100) }
          });

          // Nếu quá đông thì chia nhỏ các đợt tag tiếp theo để không lỗi 2000 ký tự
          for (let i = 1; i < mentionChunks.length; i++) {
            await targetChannel.send({
              content: `🔔 *(Tiếp)* ${mentionChunks[i]}`
            });
          }
        } catch (err) {
          console.error('Lỗi gửi tin nhắc vote:', err);
          return await interaction.editReply({
            content: '⚠️ Không thể gửi tin nhắn nhắc vote vào kênh (kiểm tra quyền gửi tin nhắn của bot).'
          });
        }

        return await interaction.editReply({
          content: `✅ Đã gửi nhắc vote kèm tin nhắn tới **${unvotedIds.length}** thành viên chưa vote tại <#${targetChannel.id}>!${fetchWarning ? `\n${fetchWarning}` : ''}`
        });
      }

      // ---- XUẤT JSON ----
      if (interaction.isButton() && customId.startsWith('adm_export_')) {
        await interaction.deferReply({ ephemeral: true }).catch(() => {});
        const targetMsgId = customId.replace('adm_export_', '');
        const targetSession = activeSessions.get(targetMsgId);

        if (!targetSession) {
          return await interaction.editReply({ content: '⚠️ Không tìm thấy dữ liệu phiên này!' });
        }

        const jsonAttachment = createJSONAttachment(targetSession);
        return await interaction.editReply({
          content: '📁 **Dữ liệu JSON của phiên điểm danh hiện tại:**',
          files: [jsonAttachment]
        });
      }

      // ---- ĐÓNG PHIÊN ----
      if (interaction.isButton() && customId.startsWith('adm_close_')) {
        await interaction.deferReply({ ephemeral: true }).catch(() => {});
        const targetMsgId = customId.replace('adm_close_', '');
        const targetSession = activeSessions.get(targetMsgId);

        if (!targetSession) {
          return await interaction.editReply({ content: '⚠️ Không tìm thấy dữ liệu phiên này!' });
        }
        if (!hasAdminPermission(interaction, targetSession)) {
          return await interaction.editReply({ content: '🚫 Bạn không có quyền đóng phiên này!' });
        }

        if (targetSession.isOpen) {
          targetSession.isOpen = false;
          try {
            const msg = await fetchSessionMessage(targetSession);
            if (msg) {
              await msg.edit({
                content: '🛑 **Phiên điểm danh đã được ĐÓNG bởi Quản Trị Viên!**',
                embeds: [buildEmbed(targetSession)],
                components: buildComponents(false)
              });
            }
            const targetChannel = targetSession.channelId
              ? await client.channels.fetch(targetSession.channelId)
              : interaction.channel;
            const jsonAttachment = createJSONAttachment(targetSession);
            await targetChannel.send({
              content: '📄 **Dữ liệu điểm danh dạng JSON:**',
              embeds: [buildSummaryEmbed(targetSession)],
              files: [jsonAttachment]
            });
          } catch (e) {
            console.error('Lỗi khi đóng phiên:', e);
          }
        }
        return await interaction.editReply({
          content: '🛑 Đã đóng phiên và xuất bảng tổng kết kèm file JSON!'
        });
      }

      // ---- MỞ MODAL ĐỔI TÊN ----
      if (interaction.isButton() && customId.startsWith('adm_edit_')) {
        const targetMsgId = customId.replace('adm_edit_', '');
        const targetSession = activeSessions.get(targetMsgId);

        if (!targetSession) {
          return await interaction.reply({
            content: '⚠️ Không tìm thấy dữ liệu phiên này!',
            ephemeral: true
          });
        }
        if (!hasAdminPermission(interaction, targetSession)) {
          return await interaction.reply({
            content: '🚫 Bạn không có quyền đổi tên phiên này!',
            ephemeral: true
          });
        }

        const modal = new ModalBuilder()
          .setCustomId(`modal_edit_${targetMsgId}`)
          .setTitle('Đổi tên phiên điểm danh')
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('new_title')
                .setLabel('Tên mới')
                .setValue(targetSession.title.slice(0, 100))
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
            )
          );
        return await interaction.showModal(modal);
      }

      // ---- XỬ LÝ ĐỔI TÊN (SỬA ĐÚNG BẢNG GỐC) ----
      if (interaction.isModalSubmit() && customId.startsWith('modal_edit_')) {
        await interaction.deferReply({ ephemeral: true }).catch(() => {});
        const targetMsgId = customId.replace('modal_edit_', '');
        const targetSession = activeSessions.get(targetMsgId);

        if (!targetSession) {
          return await interaction.editReply({ content: '⚠️ Không tìm thấy dữ liệu phiên này!' });
        }

        targetSession.title = interaction.fields.getTextInputValue('new_title').trim();
        const msg = await fetchSessionMessage(targetSession);
        if (msg) {
          await msg.edit({ embeds: [buildEmbed(targetSession)] }).catch(() => {});
        }
        return await interaction.editReply({ content: '✅ Đã cập nhật tên phiên trên bảng gốc!' });
      }

      // ---- CÁC NÚT ĐIỂM DANH CÔNG KHAI ----
      const session = activeSessions.get(interaction.message?.id);

      if (session && !session.isOpen) {
        return await interaction.reply({
          content: '🔴 Phiên điểm danh này đã kết thúc!',
          ephemeral: true
        });
      }

      if (interaction.isButton() && customId.startsWith('c_')) {
        const classId = customId.replace('c_', '');
        const modal = new ModalBuilder()
          .setCustomId(`m_join_${classId}`)
          .setTitle('Điểm Danh Môn Phái')
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('ingame')
                .setLabel('Tên nhân vật (In-game)')
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
            )
          );
        return await interaction.showModal(modal);
      }

      if (interaction.isModalSubmit() && customId.startsWith('m_join_')) {
        await interaction.deferUpdate().catch(() => {});
        const classId = customId.replace('m_join_', '');
        if (!session || !session.isOpen) {
          return await interaction.followUp({ content: '⚠️ Phiên đã đóng!', ephemeral: true });
        }

        const ingame = interaction.fields.getTextInputValue('ingame').trim();

        CLASSES.forEach(c => {
          if (session.members[c.id]) {
            session.members[c.id] = session.members[c.id].filter(
              m => m.userId !== interaction.user.id
            );
          }
        });
        session.busyList = session.busyList.filter(b => b.userId !== interaction.user.id);

        if (!session.members[classId]) session.members[classId] = [];
        session.members[classId].push({ userId: interaction.user.id, name: ingame });

        try {
          await interaction.message.edit({ embeds: [buildEmbed(session)] });
        } catch (e) {}
        return await interaction.followUp({ content: '✅ Đã ghi nhận điểm danh!', ephemeral: true });
      }

      if (interaction.isButton() && customId === 'a_busy') {
        const modal = new ModalBuilder()
          .setCustomId('m_busy')
          .setTitle('Báo Bận Vắng Mặt')
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('ingame')
                .setLabel('Tên In-game')
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
            ),
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('reason')
                .setLabel('Lý do bận')
                .setStyle(TextInputStyle.Paragraph)
                .setRequired(true)
            )
          );
        return await interaction.showModal(modal);
      }

      if (interaction.isModalSubmit() && customId === 'm_busy') {
        await interaction.deferUpdate().catch(() => {});
        if (!session || !session.isOpen) {
          return await interaction.followUp({ content: '⚠️ Phiên đã đóng!', ephemeral: true });
        }

        const ingame = interaction.fields.getTextInputValue('ingame').trim();
        const reason = interaction.fields.getTextInputValue('reason').trim();

        CLASSES.forEach(c => {
          if (session.members[c.id]) {
            session.members[c.id] = session.members[c.id].filter(
              m => m.userId !== interaction.user.id
            );
          }
        });
        session.busyList = session.busyList.filter(b => b.userId !== interaction.user.id);
        session.busyList.push({ userId: interaction.user.id, ingame, reason });

        try {
          await interaction.message.edit({ embeds: [buildEmbed(session)] });
        } catch (e) {}
        return await interaction.followUp({ content: '⌛ Đã ghi nhận báo bận!', ephemeral: true });
      }

      if (interaction.isButton() && customId === 'a_cancelbusy') {
        await interaction.deferUpdate().catch(() => {});
        if (!session || !session.isOpen) return;
        session.busyList = session.busyList.filter(b => b.userId !== interaction.user.id);
        try {
          await interaction.message.edit({ embeds: [buildEmbed(session)] });
        } catch (e) {}
        return await interaction.followUp({ content: '🗑️ Đã xóa thông tin báo bận!', ephemeral: true });
      }

      if (interaction.isButton() && customId === 'a_cancel') {
        await interaction.deferUpdate().catch(() => {});
        if (!session || !session.isOpen) return;

        CLASSES.forEach(c => {
          if (session.members[c.id]) {
            session.members[c.id] = session.members[c.id].filter(
              m => m.userId !== interaction.user.id
            );
          }
        });
        session.busyList = session.busyList.filter(b => b.userId !== interaction.user.id);
        try {
          await interaction.message.edit({ embeds: [buildEmbed(session)] });
        } catch (e) {}
        return await interaction.followUp({ content: '❌ Đã hủy đăng ký điểm danh!', ephemeral: true });
      }
    }
  } catch (err) {
    console.error('Lỗi khi xử lý Interaction:', err);
  }
});

client.login(TOKEN);
