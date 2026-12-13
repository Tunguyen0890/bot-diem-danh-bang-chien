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
  AttachmentBuilder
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
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.MessageContent
  ]
});

const activeSessions = new Map();
const sessionsById = new Map();

process.on('unhandledRejection', (error) => console.error('Hệ thống bắt Unhandled Rejection:', error));
process.on('uncaughtException', (error) => console.error('Hệ thống bắt Uncaught Exception:', error));

// ===== CÁC HÀM HỖ TRỢ =====

function generateSessionId() {
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${Date.now().toString().slice(-6)}${rand}`;
}

function getVotedUserIds(session) {
  const voted = new Set();
  if (!session) return voted;

  CLASSES.forEach(c => {
    const list = session.members?.[c.id] || [];
    list.forEach(m => voted.add(m.userId));
  });

  (session.busyList || []).forEach(b => voted.add(b.userId));
  return voted;
}

async function getUnvotedMembersForRole(guild, session, role) {
  await guild.members.fetch();
  const votedIds = getVotedUserIds(session);

  return role.members
    .filter(member => !member.user.bot && !votedIds.has(member.id))
    .map(member => member);
}

function buildSessionJSON(session) {
  const jsonOutput = {
    session_id: session.id,
    title: session.title,
    created_by: session.creatorId,
    created_at: session.createdAt || new Date().toISOString(),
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

function buildEmbed(session) {
  let total = 0;
  CLASSES.forEach(c => total += (session.members?.[c.id]?.length || 0));

  const embed = new EmbedBuilder()
    .setTitle(`⚔️ BẢNG BÁO DANH: ${session.title}`)
    .setThumbnail(BANNER_IMAGE)
    .setColor(session.isOpen ? '#0099FF' : '#FF0000')
    .addFields(
      { name: '🆔 ID Phiên', value: `\`${session.id}\``, inline: true },
      { name: '📌 Trạng thái', value: session.isOpen ? '🟢 **ĐANG MỞ BÁO DANH**' : '🔴 **ĐÃ ĐÓNG**', inline: true },
      { name: '⏳ Thời hạn', value: session.expiresAt ? `<t:${Math.floor(session.expiresAt / 1000)}:R>` : 'Không giới hạn', inline: true },
      { name: `👥 Tổng số tham gia: **${total}** người`, value: '─────────────────────────────', inline: false }
    );

  if (session.busyList?.length > 0) {
    const busyText = session.busyList.map((b, i) => `${i + 1}. <@${b.userId}> | **${b.ingame}** (${b.reason})`).join('\n');
    embed.addFields({ name: `⚠️ Báo Bận (${session.busyList.length})`, value: busyText, inline: false });
  }

  CLASSES.forEach(c => {
    const list = session.members?.[c.id] || [];
    const text = list.length > 0 ? list.map((m, i) => `${i + 1}. <@${m.userId}> (${m.name})`).join('\n') : '*Chưa có ai*';
    embed.addFields({ name: `${getEmojiString(c.emoji)} ${c.name} (${list.length})`, value: text, inline: true });
  });

  embed.setFooter({ text: `ID: ${session.id} • Cập nhật lúc: ${new Date().toLocaleTimeString('vi-VN')}` });
  return embed;
}

function buildSummaryEmbed(session) {
  let total = 0;
  CLASSES.forEach(c => total += (session.members?.[c.id]?.length || 0));

  const embed = new EmbedBuilder()
    .setTitle(`📊 TỔNG KẾT ĐIỂM DANH: ${session.title}`)
    .setThumbnail(BANNER_IMAGE)
    .setColor('#00FF66')
    .setDescription(`🆔 **ID Phiên:** \`${session.id}\`\n🔒 **Phiên điểm danh đã chính thức khép lại!**\nThống kê tổng hợp số lượng đệ tử các môn phái tham gia:`)
    .addFields(
      { name: '👥 Tổng người tham gia', value: `**${total}** thành viên`, inline: true },
      { name: '⚠️ Tổng số báo bận', value: `**${session.busyList?.length || 0}** người`, inline: true }
    );

  const classSummaryText = CLASSES.map(c => {
    const count = session.members?.[c.id]?.length || 0;
    return `${getEmojiString(c.emoji)} **${c.name}**: \`${count}\` đệ tử`;
  }).join('\n');

  embed.addFields({ name: '⚔️ Phân chia lực lượng môn phái', value: classSummaryText, inline: false });

  if (session.busyList?.length > 0) {
    const busySummary = session.busyList.map((b, i) => `${i + 1}. <@${b.userId}> (${b.ingame}) - Lý do: *${b.reason}*`).join('\n');
    embed.addFields({ name: '📝 Danh sách báo bận chi tiết', value: busySummary, inline: false });
  }

  embed.setFooter({ text: `ID: ${session.id} • Hoàn tất tổng kết lúc: ${new Date().toLocaleTimeString('vi-VN')}` });
  return embed;
}

function buildComponents(isOpen = true) {
  const rows = [];
  let currentRow = new ActionRowBuilder();

  CLASSES.forEach((c, idx) => {
    if (idx > 0 && idx % 4 === 0) {
      if (rows.length < 3) {
        rows.push(currentRow);
        currentRow = new ActionRowBuilder();
      }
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

  if (currentRow.components.length > 0 && rows.length < 3) rows.push(currentRow);

  rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('a_cancel').setLabel('Hủy ĐK').setEmoji('❌').setStyle(ButtonStyle.Danger).setDisabled(!isOpen),
    new ButtonBuilder().setCustomId('a_busy').setLabel('Báo Bận').setEmoji('⏳').setStyle(ButtonStyle.Secondary).setDisabled(!isOpen),
    new ButtonBuilder().setCustomId('a_cancelbusy').setLabel('Hủy Bận').setEmoji('🗑️').setStyle(ButtonStyle.Secondary).setDisabled(!isOpen)
  ));

  rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('a_admin').setLabel('Quản Lý').setEmoji('🛠️').setStyle(ButtonStyle.Primary)
  ));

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
          .setDescription('Tạo phiên điểm danh Bang chiến kèm ID')
          .addStringOption(opt => opt.setName('ten').setDescription('Tên phiên điểm danh').setRequired(true))
          .addNumberOption(opt => opt.setName('gio').setDescription('Thời gian mở (giờ)').setRequired(false))
          .addChannelOption(opt => opt.setName('kenh').setDescription('Kênh gửi bảng').addChannelTypes(ChannelType.GuildText).setRequired(false)),

        new SlashCommandBuilder()
          .setName('check-vote')
          .setDescription('Kiểm tra trạng thái vote của một role theo ID bảng')
          .addStringOption(opt => opt.setName('id').setDescription('ID bảng vote đã tạo').setRequired(true))
          .addRoleOption(opt => opt.setName('role').setDescription('Role cần kiểm tra').setRequired(true)),

        new SlashCommandBuilder()
          .setName('ping-chua-vote')
          .setDescription('Ping những người chưa vote theo ID bảng kèm lời nhắn')
          .addStringOption(opt => opt.setName('id').setDescription('ID bảng vote').setRequired(true))
          .addStringOption(opt => opt.setName('loi_nhan').setDescription('Lời nhắn gửi kèm khi ping').setRequired(true))
          .addRoleOption(opt => opt.setName('role').setDescription('Lọc lại theo role cụ thể (tùy chọn)').setRequired(false)),

        new SlashCommandBuilder()
          .setName('noi')
          .setDescription('Nhờ bot nói hộ nội dung')
          .addStringOption(opt => opt.setName('noidung').setDescription('Nội dung bot cần nói').setRequired(true))
          .addChannelOption(opt => opt.setName('kenh').setDescription('Kênh muốn gửi (mặc định kênh hiện tại)').addChannelTypes(ChannelType.GuildText).setRequired(false))
          .addStringOption(opt => opt.setName('tra_loi_id').setDescription('ID tin nhắn muốn bot trả lời (tùy chọn)').setRequired(false))
          .addAttachmentOption(opt => opt.setName('anh').setDescription('Ảnh đính kèm (tùy chọn)').setRequired(false))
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
      const { commandName } = interaction;

      if (commandName === 'tao-phien') {
        const title = interaction.options.getString('ten');
        const hours = interaction.options.getNumber('gio');
        const channel = interaction.options.getChannel('kenh') || interaction.channel;

        await interaction.reply({ content: '⏳ Đang tạo phiên điểm danh...', ephemeral: true });

        const expiresAt = hours ? Date.now() + (hours * 3600 * 1000) : null;
        const sessionId = generateSessionId();
        const session = {
          id: sessionId,
          createdAt: new Date().toISOString(),
          creatorId: interaction.user.id,
          title,
          isOpen: true,
          expiresAt,
          members: {},
          busyList: [],
          lastCheckedRoleId: null,
          lastUnvotedIds: []
        };
        CLASSES.forEach(c => session.members[c.id] = []);

        const sentMsg = await channel.send({
          content: `🆔 **ID Bảng Vote:** \`${sessionId}\``,
          embeds: [buildEmbed(session)],
          components: buildComponents(true)
        });

        session.messageId = sentMsg.id;
        session.channelId = channel.id;
        activeSessions.set(sentMsg.id, session);
        sessionsById.set(sessionId, session);

        await interaction.editReply({
          content: `✅ Đã tạo bảng điểm danh tại <#${channel.id}> với ID: \`${sessionId}\``
        });

        if (expiresAt) {
          setTimeout(async () => {
            if (session.isOpen) {
              session.isOpen = false;
              try {
                const msg = await channel.messages.fetch(sentMsg.id);
                if (msg) {
                  await msg.edit({
                    content: `⏰ **Phiên điểm danh (\`${session.id}\`) đã tự động ĐÓNG!**`,
                    embeds: [buildEmbed(session)],
                    components: buildComponents(false)
                  });
                  const jsonAttachment = createJSONAttachment(session);
                  await channel.send({
                    content: `📄 **Dữ liệu điểm danh dạng JSON (ID: \`${session.id}\`):**`,
                    embeds: [buildSummaryEmbed(session)],
                    files: [jsonAttachment]
                  });
                }
              } catch (err) {}
            }
          }, hours * 3600 * 1000);
        }
        return;
      }

      if (commandName === 'check-vote') {
        const sessionId = interaction.options.getString('id').trim();
        const role = interaction.options.getRole('role');

        await interaction.deferReply({ ephemeral: true });

        const session = sessionsById.get(sessionId);
        if (!session) {
          return await interaction.editReply({
            content: `❌ Không tìm thấy bảng vote nào có ID \`${sessionId}\` (hoặc bot vừa khởi động lại).`
          });
        }

        const unvotedMembers = await getUnvotedMembersForRole(interaction.guild, session, role);
        const totalRoleMembers = role.members.filter(m => !m.user.bot).size;
        const votedCount = Math.max(0, totalRoleMembers - unvotedMembers.length);

        session.lastCheckedRoleId = role.id;
        session.lastUnvotedIds = unvotedMembers.map(m => m.id);

        const unvotedText = unvotedMembers.length > 0
          ? unvotedMembers.map((m, idx) => `${idx + 1}. <@${m.id}>`).join('\n').slice(0, 1000)
          : '🎉 Tất cả thành viên có role này đã vote!';

        const embed = new EmbedBuilder()
          .setTitle(`📋 CHECK VOTE ROLE: ${role.name}`)
          .setColor('#FFA500')
          .addFields(
            { name: '🆔 ID Phiên', value: `\`${session.id}\``, inline: true },
            { name: '📌 Tên Phiên', value: session.title, inline: true },
            { name: '📊 Tiến độ', value: `**${votedCount}/${totalRoleMembers}** đã vote`, inline: true },
            { name: `❌ Chưa vote (${unvotedMembers.length})`, value: unvotedText, inline: false }
          )
          .setFooter({ text: `Dùng /ping-chua-vote id:${session.id} loi_nhan:... để ping danh sách này` });

        return await interaction.editReply({ embeds: [embed] });
      }

      if (commandName === 'ping-chua-vote') {
        const sessionId = interaction.options.getString('id').trim();
        const message = interaction.options.getString('loi_nhan');
        const role = interaction.options.getRole('role');

        await interaction.deferReply({ ephemeral: true });

        const session = sessionsById.get(sessionId);
        if (!session) {
          return await interaction.editReply({
            content: `❌ Không tìm thấy bảng vote nào có ID \`${sessionId}\`.`
          });
        }

        let targetIds = [];
        if (role) {
          const unvotedMembers = await getUnvotedMembersForRole(interaction.guild, session, role);
          targetIds = unvotedMembers.map(m => m.id);
        } else if (Array.isArray(session.lastUnvotedIds) && session.lastUnvotedIds.length > 0) {
          const votedIds = getVotedUserIds(session);
          targetIds = session.lastUnvotedIds.filter(id => !votedIds.has(id));
        } else {
          return await interaction.editReply({
            content: `⚠️ Bạn chưa chạy \`/check-vote\` cho ID \`${sessionId}\` và cũng chưa chọn \`role\`. Vui lòng chạy \`/check-vote\` trước hoặc truyền thêm tham số \`role\`.`
          });
        }

        if (targetIds.length === 0) {
          return await interaction.editReply({
            content: `✅ Không còn ai trong danh sách cần ping cho phiên \`${sessionId}\`.`
          });
        }

        const mentions = targetIds.map(id => `<@${id}>`);
        const header = `📣 **Nhắc nhở vote phiên \`${session.id}\` (${session.title}):**\n💬 *${message}*\n\n`;

        // Chia nhỏ tin nhắn nếu vượt giới hạn 2000 ký tự của Discord
        let chunk = header;
        for (const mention of mentions) {
          if ((chunk + mention + ' ').length > 1950) {
            await interaction.channel.send({
              content: chunk.trim(),
              allowedMentions: { users: targetIds }
            });
            chunk = '';
          }
          chunk += `${mention} `;
        }

        if (chunk.trim().length > 0) {
          await interaction.channel.send({
            content: chunk.trim(),
            allowedMentions: { users: targetIds }
          });
        }

        return await interaction.editReply({
          content: `✅ Đã ping **${targetIds.length}** người chưa vote tại <#${interaction.channel.id}>.`
        });
      }

      if (commandName === 'noi') {
        const content = interaction.options.getString('noidung');
        const targetChannel = interaction.options.getChannel('kenh') || interaction.channel;
        const replyToId = interaction.options.getString('tra_loi_id');
        const attachment = interaction.options.getAttachment('anh');

        await interaction.deferReply({ ephemeral: true });

        const payload = { content };
        if (attachment) {
          payload.files = [attachment];
        }
        if (replyToId) {
          try {
            const targetMsg = await targetChannel.messages.fetch(replyToId.trim());
            payload.reply = { messageReference: targetMsg.id };
          } catch (e) {
            return await interaction.editReply({
              content: `❌ Không tìm thấy tin nhắn có ID \`${replyToId}\` trong <#${targetChannel.id}>.`
            });
          }
        }

        await targetChannel.send(payload);
        return await interaction.editReply({
          content: `✅ Đã gửi tin nhắn tới <#${targetChannel.id}>.`
        });
      }
    }

    // 2. PHÂN LOẠI BUTTON VÀ MODAL ĐIỂM DANH
    if (interaction.isButton() || interaction.isModalSubmit()) {
      const msgId = interaction.message?.id;
      let session = activeSessions.get(msgId);

      if (interaction.isButton() && interaction.customId === 'a_admin') {
        await interaction.deferReply({ ephemeral: true }).catch(() => {});

        if (!session) return await interaction.editReply({ content: '⚠️ Dữ liệu phiên không tồn tại trên bộ nhớ tạm!' });

        const isOwner = session.creatorId === interaction.user.id;
        const isServerOwner = interaction.guild?.ownerId === interaction.user.id;
        const isAdmin = interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator);
        const hasManagerRole = interaction.member?.roles?.cache.some(r =>
          ['điều phối', 'quản lý', 'quản lí', 'dieu phoi', 'quan ly'].includes(r.name.toLowerCase())
        );

        if (!isOwner && !isServerOwner && !isAdmin && !hasManagerRole) {
          return await interaction.editReply({
            content: '🚫 **Chỉ Chủ Server, Người Tạo Phiên, Điều Phối hoặc Quản Lý mới có thể mở menu này!**'
          });
        }

        const adminRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('adm_close').setLabel('Đóng Phiên').setEmoji('🛑').setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId('adm_edit').setLabel('Đổi Tên').setEmoji('✏️').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId('adm_export_json').setLabel('Xuất JSON').setEmoji('📄').setStyle(ButtonStyle.Success)
        );
        return await interaction.editReply({ content: '🛠️ **Bảng điều khiển admin:**', components: [adminRow] });
      }

      if (interaction.isButton() && interaction.customId === 'adm_export_json') {
        await interaction.deferReply({ ephemeral: true }).catch(() => {});
        const parentMsg = interaction.message.reference?.messageId;
        const targetSession = activeSessions.get(parentMsg) || session;

        if (!targetSession) {
          return await interaction.editReply({ content: '⚠️ Không tìm thấy dữ liệu phiên này!' });
        }

        const jsonAttachment = createJSONAttachment(targetSession);
        return await interaction.editReply({
          content: '📁 **Dữ liệu JSON của phiên điểm danh hiện tại:**',
          files: [jsonAttachment]
        });
      }

      if (interaction.isButton() && interaction.customId === 'adm_close') {
        await interaction.deferReply({ ephemeral: true }).catch(() => {});
        const parentMsg = interaction.message.reference?.messageId;
        const targetSession = activeSessions.get(parentMsg) || session;

        if (targetSession && targetSession.isOpen) {
          targetSession.isOpen = false;
          try {
            const msg = await interaction.channel.messages.fetch(targetSession.messageId);
            if (msg) {
              await msg.edit({
                content: `🛑 **Phiên điểm danh (\`${targetSession.id}\`) đã được ĐÓNG bởi Quản Trị Viên!**`,
                embeds: [buildEmbed(targetSession)],
                components: buildComponents(false)
              });
            }
            const jsonAttachment = createJSONAttachment(targetSession);
            await interaction.channel.send({
              content: `📄 **Dữ liệu điểm danh dạng JSON (ID: \`${targetSession.id}\`):**`,
              embeds: [buildSummaryEmbed(targetSession)],
              files: [jsonAttachment]
            });
          } catch (e) {}
        }
        return await interaction.editReply({ content: '🛑 Đã đóng phiên và xuất bảng tổng kết kèm file JSON!' });
      }

      if (interaction.isButton() && interaction.customId === 'adm_edit') {
        const modal = new ModalBuilder()
          .setCustomId('modal_edit')
          .setTitle('Đổi tên phiên điểm danh')
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder().setCustomId('new_title').setLabel('Tên mới').setStyle(TextInputStyle.Short).setRequired(true)
            )
          );
        return await interaction.showModal(modal);
      }

      if (interaction.isModalSubmit() && interaction.customId === 'modal_edit') {
        await interaction.deferUpdate().catch(() => {});
        if (session) {
          session.title = interaction.fields.getTextInputValue('new_title');
          try {
            await interaction.message.edit({ embeds: [buildEmbed(session)] });
          } catch (e) {}
        }
        return await interaction.followUp({ content: '✅ Đã cập nhật tên phiên!', ephemeral: true });
      }

      if (session && !session.isOpen) {
        return await interaction.reply({ content: '🔴 Phiên điểm danh này đã kết thúc!', ephemeral: true });
      }

      if (interaction.isButton() && interaction.customId.startsWith('c_')) {
        const classId = interaction.customId.replace('c_', '');
        const modal = new ModalBuilder()
          .setCustomId(`m_join_${classId}`)
          .setTitle('Điểm Danh Môn Phái')
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder().setCustomId('ingame').setLabel('Tên nhân vật (In-game)').setStyle(TextInputStyle.Short).setRequired(true)
            )
          );
        return await interaction.showModal(modal);
      }

      if (interaction.isModalSubmit() && interaction.customId.startsWith('m_join_')) {
        await interaction.deferUpdate().catch(() => {});
        const classId = interaction.customId.replace('m_join_', '');
        if (!session || !session.isOpen) return await interaction.followUp({ content: '⚠️ Phiên đã đóng!', ephemeral: true });

        const ingame = interaction.fields.getTextInputValue('ingame');

        CLASSES.forEach(c => {
          if (session.members[c.id]) {
            session.members[c.id] = session.members[c.id].filter(m => m.userId !== interaction.user.id);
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

      if (interaction.isButton() && interaction.customId === 'a_busy') {
        const modal = new ModalBuilder()
          .setCustomId('m_busy')
          .setTitle('Báo Bận Vắng Mặt')
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder().setCustomId('ingame').setLabel('Tên In-game').setStyle(TextInputStyle.Short).setRequired(true)
            ),
            new ActionRowBuilder().addComponents(
              new TextInputBuilder().setCustomId('reason').setLabel('Lý do bận').setStyle(TextInputStyle.Paragraph).setRequired(true)
            )
          );
        return await interaction.showModal(modal);
      }

      if (interaction.isModalSubmit() && interaction.customId === 'm_busy') {
        await interaction.deferUpdate().catch(() => {});
        if (!session || !session.isOpen) return await interaction.followUp({ content: '⚠️ Phiên đã đóng!', ephemeral: true });

        const ingame = interaction.fields.getTextInputValue('ingame');
        const reason = interaction.fields.getTextInputValue('reason');

        CLASSES.forEach(c => {
          if (session.members[c.id]) {
            session.members[c.id] = session.members[c.id].filter(m => m.userId !== interaction.user.id);
          }
        });
        session.busyList = session.busyList.filter(b => b.userId !== interaction.user.id);
        session.busyList.push({ userId: interaction.user.id, ingame, reason });

        try {
          await interaction.message.edit({ embeds: [buildEmbed(session)] });
        } catch (e) {}
        return await interaction.followUp({ content: '⌛ Đã ghi nhận báo bận!', ephemeral: true });
      }

      if (interaction.isButton() && interaction.customId === 'a_cancelbusy') {
        await interaction.deferUpdate().catch(() => {});
        if (!session || !session.isOpen) return;
        session.busyList = session.busyList.filter(b => b.userId !== interaction.user.id);
        try {
          await interaction.message.edit({ embeds: [buildEmbed(session)] });
        } catch (e) {}
        return await interaction.followUp({ content: '🗑️ Đã xóa thông tin báo bận!', ephemeral: true });
      }

      if (interaction.isButton() && interaction.customId === 'a_cancel') {
        await interaction.deferUpdate().catch(() => {});
        if (!session || !session.isOpen) return;

        CLASSES.forEach(c => {
          if (session.members[c.id]) {
            session.members[c.id] = session.members[c.id].filter(m => m.userId !== interaction.user.id);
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
