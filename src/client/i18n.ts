export type Locale = 'zh-CN' | 'en-US';

const zh = {
  brand:'SparkChat', signIn:'登录', signUp:'创建账号', welcomeBack:'欢迎回来', createAccount:'创建你的 SparkChat 账号',
  id:'SparkChat ID', nickname:'昵称', password:'密码', passwordHint:'至少 12 个字符；密码只以哈希形式保存。',
  sparkCallUsername:'SparkCall 用户名（可选）', sparkCallHint:'这是独立字段，不是 SparkChat ID。留空则不显示呼叫入口。',
  submit:'继续', switchToSignUp:'还没有账号？创建一个', switchToSignIn:'已有账号？去登录', language:'语言', signOut:'退出登录',
  home:'聊天', findPeople:'找人', friends:'好友', requests:'请求与邀请', settings:'设置', newGroup:'新建群组', groupName:'群组名称',
  create:'创建', cancel:'取消', searchHint:'按 SparkChat ID 搜索', search:'搜索', noResults:'没有找到可显示的账号。',
  noConversation:'选择一个对话，或先在“找人”中认识新朋友。', noMessages:'还没有消息，打个招呼吧。', messagePlaceholder:'输入消息，支持 Markdown…',
  send:'发送', attach:'上传文件', group:'群组', direct:'私聊', invitePeople:'邀请成员', inviteHint:'输入 SparkChat ID，多个 ID 用逗号分隔', invite:'发送邀请',
  profile:'个人资料', callInSparkCall:'在 SparkCall 中呼叫', addFriend:'发送好友请求', requestSent:'好友请求已发送。', message:'发消息', block:'屏蔽此用户', unblock:'解除屏蔽',
  online:'在线', recentlyActive:'最近活跃', unknownUser:'SparkChat 用户', incomingRequests:'收到的好友请求', outgoingRequests:'发出的好友请求',
  accept:'接受', decline:'拒绝', pending:'等待回应', groupInvitations:'群组邀请（接受后才会加入）', noRequests:'目前没有待处理的请求或邀请。', invitedBy:'邀请人',
  profileSettings:'资料', privacySettings:'隐私与互动', save:'保存', saved:'已保存。', avatar:'头像', uploadAvatar:'上传头像', removeAvatar:'移除头像',
  visibility:'谁可以查看', everyone:'本服务器所有人', friendsOnly:'仅本服务器好友', onlyMe:'仅自己', idDiscoverability:'允许通过 SparkChat ID 搜索到我',
  directMessages:'谁可以给我发私信', friendRequests:'谁可以向我发送好友请求', groupInvites:'谁可以邀请我加入群组', allowAll:'所有本服务器用户', closed:'关闭',
  presence:'在线/最近活跃状态', friendsList:'好友列表', callUsername:'SparkCall 用户名可见范围', privacyNote:'屏蔽优先于隐私设置；群组邀请不会自动加入。设置影响新请求；已有邀请仍可接受，除非被屏蔽或拒绝。',
  blockedList:'已屏蔽账号', noBlocks:'没有屏蔽账号。', hideId:'关闭 ID 搜索后，非好友无法通过目录找到你。', friendListHidden:'此用户没有向你开放好友列表。',
  searchMin:'输入至少 3 个字符。', sendFailed:'发送失败，请检查权限或连接后重试。', invalidCredentials:'账号或密码不正确。', usernameTaken:'该 SparkChat ID 已被使用。',
  requestNotAllowed:'对方当前不接受好友请求。', messageNotAllowed:'对方当前不接受你的私信。', inviteNotAllowed:'部分用户不接受邀请，或你没有权限邀请。',
  blockedError:'操作因屏蔽关系无法完成。', rateLimited:'操作太频繁，请稍后再试。', fileTooLarge:'文件太大。普通文件上限 20 MB，头像上限 5 MB。',
  invalidAvatar:'头像需为 PNG、JPEG、GIF 或 WebP 图片。', invalidFile:'文件引用无效；只能引用自己上传的文件。', networkError:'网络暂不可用。', genericError:'操作未能完成。',
  enterUsername:'请输入 SparkChat ID。', enterGroupName:'请输入群组名称。', accountCreated:'账号已创建。', chatDisabled:'此用户目前不接受私信。',
  requestDisabled:'此用户目前不接受好友请求。', groupDisabled:'此用户目前不接受群组邀请。', groupMembers:'群组成员', fileRefHelp:'文件与消息分开保存；上传后会插入 file<…> 引用。远程 URL 只作为链接展示，不会由服务器抓取。',
  createdGroup:'群组已创建。', inviteSent:'群组邀请已发送；对方接受后才会加入。', accountRules:'ID 为 3–32 位小写字母、数字或下划线，创建后不可更改；昵称最多 40 字；密码需 12–128 字符。',
  noCall:'未填写 SparkCall 用户名，暂时没有呼叫入口。', friendAccepted:'好友请求已接受。', requestDeclined:'请求已拒绝。', inviteAccepted:'已加入群组。', inviteDeclined:'已拒绝邀请。',
  blockedSuccess:'已屏蔽。', unblockedSuccess:'已解除屏蔽。', friendRemoved:'好友已删除。', groupLimit:'群组最多 50 人（含待接受邀请）。',
  blockInfo:'屏蔽会解除双方好友关系、取消待处理请求和邀请；解除屏蔽不会自动恢复好友关系。', privacyHelp:'“好友”只指此 SparkChat 服务器内已接受的好友。用户屏蔽优先于所有范围。',
  serverPrivacy:'服务器运营者可访问服务器上的账号、消息和文件。自托管不等于端到端加密。', accountRecovery:'当前版本不提供账户找回；请妥善保存密码并备份实例数据。',
  imageMetaNote:'头像上传会保留原始图片字节和元数据；上传前请移除不想分享的信息。', mediaPrivacy:'文件只有在消息引用后，才对该对话成员开放下载。',
  noCrossServer:'不支持跨服务器好友或服务器联邦。', directInfo:'好友关系仅属于当前服务器，不支持跨服好友或联邦。', noE2EE:'当前版本不提供端到端加密。', noAdminExceptions:'当前版本没有管理员例外。',
  fileInUse:'该文件仍被消息或头像使用。', userNotFound:'用户不存在或资料不可见。', fileSyntax:'语法：file<URL>；本地上传使用 /api/media/{id}。',
  safeMarkdown:'支持 Markdown；原始 HTML 和脚本不会执行。', externalHelp:'服务器不会抓取远程 URL。', idVisibility:'SparkChat ID 可见范围', nicknameVisibility:'昵称可见范围',
  avatarVisibility:'头像可见范围', sparkcallVisibility:'SparkCall 用户名可见范围', presenceVisibility:'在线状态可见范围', friendsVisibility:'好友列表可见范围',
  idSearch:'允许他人通过 ID 搜索到我', allServer:'本服务器所有人', friendsServer:'仅本服务器好友', selfOnly:'仅自己', disabled:'关闭',
  usernamePlaceholder:'例如：jiaqi_01', nicknamePlaceholder:'例如：嘉骐', passwordPlaceholder:'至少 12 个字符', callPlaceholder:'例如：sparkcall_user',
  groupNamePlaceholder:'例如：周末读书会', groupCreatedTitle:'群组已创建', inviteFailed:'邀请未能发送。', updateFailed:'保存失败，请稍后再试。',
  attachment:'文件', loading:'正在加载…', noFriends:'还没有好友。可以通过 ID 搜索并发送请求。', createGroupNow:'创建群组', removeFriend:'删除好友',
  accepted:'已接受', declined:'已拒绝', chatInfo:'私信权限以接收方设置为准；屏蔽会立即阻止私信。', groupInfo:'待接受邀请不会成为群组成员；群组中彼此屏蔽用户的消息对你隐藏。',
  dataLocal:'SQLite 数据和上传文件保存在本服务器。', footer:'Apache-2.0 · 尹嘉骐', searchTitle:'查找本服务器用户', profileHidden:'用户按隐私设置隐藏了此字段。',
  fileUpload:'上传文件', inviteNameRequired:'请输入一个或多个 SparkChat ID。', onlyServer:'仅当前服务器', sent:'已发送', clearAvatar:'移除头像',
  account:'账号', identity:'身份与搜索', optionalProfile:'可选资料字段', interactionControl:'互动权限', onlineActivity:'在线/最近活跃状态',
  allScope:'所有本服务器用户', friendScope:'仅本服务器好友', closedScope:'关闭', onlyMeScope:'仅自己', noPending:'暂无待处理项目。',
  searchUsers:'搜索用户', myId:'我的 SparkChat ID', copy:'复制', copied:'已复制 ID。', startChat:'开始聊天', startMessage:'开始一段对话',
  groupInviteMustAccept:'群组邀请必须由用户明确接受后才会加入。', privacyDefaults:'新账号默认：ID 可搜索且对全服可见；可选资料仅自己可见；私信仅好友；好友请求允许本服用户；群组邀请仅好友。',
  saveProfile:'保存资料', savePrivacy:'保存隐私设置', saveFailed:'保存失败。', attachmentInserted:'文件引用已插入消息。', uploadSuccess:'上传完成。',
  noPendingRequests:'暂无好友请求。', blockedUsers:'已屏蔽用户', outgoing:'已发出', incoming:'收到', callUsernameRule:'最多 64 位，只能包含字母、数字、点、下划线或连字符。',
  mediaDownload:'文件会以下载方式提供，不作为 HTML 页面执行。', idHidden:'对方没有向你显示 SparkChat ID。', relationship:'关系', noProfile:'找不到该用户或资料不可见。',
  groupInvitationStatus:'等待你接受', notFriend:'非好友', isFriend:'好友', requestPending:'已发送请求', onlyCurrentServer:'只在当前服务器中有效。',
  displayName:'显示昵称', profileAvatar:'头像图片', invitationsNeedConsent:'被邀请者需明确接受后才会加入群组。', signInAgain:'请重新登录。',
  uploading:'正在上传…', callLinkSafety:'呼叫链接始终使用固定的 HTTPS 主机 call.eg.com。', dataNote:'服务器运营者可访问服务器上的数据；当前版本没有端到端加密。',
  inviteNeedsAccept:'邀请待接受时不算群组成员。', allUsers:'所有本服务器用户', friendsOnlyLabel:'仅本服务器好友', meOnly:'仅自己',
  idSearchNote:'SparkChat ID 可见范围与搜索开关彼此独立。', waiting:'等待回应', groupCreateHint:'群组创建后可邀请好友；每位受邀者都要主动接受。',
  title:'标题', messageLabel:'消息', friendRequestLabel:'好友请求', groupInviteLabel:'群组邀请', profileFields:'资料字段', back:'返回',
  chooseFile:'选择文件', accountRule:'ID 创建后不可更改；密码无法找回。', supportNote:'项目支持和反馈渠道尚未配置。',
} as const;

const en: Partial<Record<keyof typeof zh, string>> = {
  brand:'SparkChat', signIn:'Sign in', signUp:'Create account', welcomeBack:'Welcome back', createAccount:'Create your SparkChat account',
  id:'SparkChat ID', nickname:'Nickname', password:'Password', passwordHint:'At least 12 characters; passwords are stored only as hashes.',
  sparkCallUsername:'SparkCall username (optional)', sparkCallHint:'A separate field, not your SparkChat ID. Leave blank to hide the call entry.',
  submit:'Continue', switchToSignUp:'New here? Create an account', switchToSignIn:'Already have an account? Sign in', language:'Language', signOut:'Sign out',
  home:'Chats', findPeople:'Find people', friends:'Friends', requests:'Requests & invites', settings:'Settings', newGroup:'New group', groupName:'Group name',
  create:'Create', cancel:'Cancel', searchHint:'Search by SparkChat ID', search:'Search', noResults:'No accounts are visible.',
  noConversation:'Choose a conversation or find people to connect with.', noMessages:'No messages yet. Say hello.', messagePlaceholder:'Write a message. Markdown is supported…',
  send:'Send', attach:'Attach file', group:'Group', direct:'Direct message', invitePeople:'Invite members', inviteHint:'Enter SparkChat IDs separated by commas', invite:'Send invite',
  profile:'Profile', callInSparkCall:'Call in SparkCall', addFriend:'Send friend request', requestSent:'Friend request sent.', message:'Message', block:'Block user', unblock:'Unblock',
  online:'Online', recentlyActive:'Recently active', unknownUser:'SparkChat user', incomingRequests:'Incoming friend requests', outgoingRequests:'Outgoing friend requests',
  accept:'Accept', decline:'Decline', pending:'Pending', groupInvitations:'Group invitations (accept to join)', noRequests:'No pending requests or invitations.', invitedBy:'Invited by',
  profileSettings:'Profile', privacySettings:'Privacy & interactions', save:'Save', saved:'Saved.', avatar:'Avatar', uploadAvatar:'Upload avatar', removeAvatar:'Remove avatar',
  visibility:'Who can see this', everyone:'Everyone on this server', friendsOnly:'Friends on this server', onlyMe:'Only me', idDiscoverability:'Allow people to find me by SparkChat ID',
  directMessages:'Who can send me direct messages', friendRequests:'Who can send me friend requests', groupInvites:'Who can invite me to groups', allowAll:'Everyone on this server', closed:'Disabled',
  presence:'Online/recent activity', friendsList:'Friend list', callUsername:'SparkCall username visibility', privacyNote:'Blocking overrides privacy settings. Group invites never add members automatically. Settings apply to new requests; existing invites remain actionable unless blocked or declined.',
  blockedList:'Blocked accounts', noBlocks:'No blocked accounts.', hideId:'Disabling ID search removes you from the directory; friends may still see fields allowed by your settings.', friendListHidden:'This user does not share their friend list with you.',
  searchMin:'Enter at least 3 characters.', sendFailed:'Could not send. Check permissions or your connection and try again.', invalidCredentials:'The ID or password is incorrect.', usernameTaken:'That SparkChat ID is already taken.',
  requestNotAllowed:'This user is not accepting friend requests.', messageNotAllowed:'This user is not accepting your direct messages.', inviteNotAllowed:'Some users do not accept invites, or you cannot invite them.',
  blockedError:'This action is blocked by a block relationship.', rateLimited:'Too many actions. Try again shortly.', fileTooLarge:'File too large. Attachments: 20 MB; avatars: 5 MB.',
  invalidAvatar:'Avatar must be a PNG, JPEG, GIF, or WebP image.', invalidFile:'Invalid file reference; only your own uploads can be referenced.', networkError:'Network unavailable.', genericError:'The action could not be completed.',
  enterUsername:'Enter a SparkChat ID.', enterGroupName:'Enter a group name.', accountCreated:'Account created.', chatDisabled:'This user is not accepting direct messages.',
  requestDisabled:'This user is not accepting friend requests.', groupDisabled:'This user is not accepting group invitations.', groupMembers:'Group members', fileRefHelp:'Files are stored separately. Uploading inserts file<…> into a message. Remote URLs are links only; the server never fetches them.',
  createdGroup:'Group created.', inviteSent:'Group invite sent; the recipient joins only after accepting.', accountRules:'ID: 3–32 lowercase letters, digits, or underscores; immutable. Nickname: up to 40 characters. Password: 12–128 characters.',
  noCall:'No SparkCall username is set, so no call link is available.', friendAccepted:'Friend request accepted.', requestDeclined:'Request declined.', inviteAccepted:'You joined the group.', inviteDeclined:'Invitation declined.',
  blockedSuccess:'User blocked.', unblockedSuccess:'User unblocked.', friendRemoved:'Friend removed.', groupLimit:'Groups are limited to 50 members, including pending invitations.',
  blockInfo:'Blocking removes the friendship and cancels pending requests and invites. Unblocking does not restore friendship.', privacyHelp:'“Friends” means accepted friends on this SparkChat server. Blocking takes priority over every scope.',
  serverPrivacy:'The server operator can access accounts, messages, and files on the server. Self-hosting is not end-to-end encryption.', accountRecovery:'Account recovery is not available. Keep your password safe and back up your instance data.',
  imageMetaNote:'Avatar uploads preserve original bytes and metadata. Remove anything you do not want to share before uploading.', mediaPrivacy:'Files are downloadable by conversation members only after a message references them.',
  noCrossServer:'Cross-server friends and server federation are not supported.', directInfo:'Friendships apply only on this server; cross-server friends and federation are not supported.', noE2EE:'This version does not provide end-to-end encryption.', noAdminExceptions:'This version has no administrator exceptions.',
  fileInUse:'This file is still used by a message or avatar.', userNotFound:'User not found or profile not visible.', fileSyntax:'Syntax: file<URL>; local uploads use /api/media/{id}.',
  safeMarkdown:'Markdown is supported; raw HTML and scripts are not executed.', externalHelp:'The server never fetches remote URLs.', idVisibility:'SparkChat ID visibility', nicknameVisibility:'Nickname visibility',
  avatarVisibility:'Avatar visibility', sparkcallVisibility:'SparkCall username visibility', presenceVisibility:'Presence visibility', friendsVisibility:'Friend-list visibility',
  idSearch:'Allow others to find me by ID', allServer:'Everyone on this server', friendsServer:'Friends on this server', selfOnly:'Only me', disabled:'Disabled',
  usernamePlaceholder:'e.g. alex_01', nicknamePlaceholder:'e.g. Alex', passwordPlaceholder:'At least 12 characters', callPlaceholder:'e.g. sparkcall_user',
  groupNamePlaceholder:'e.g. Weekend book club', groupCreatedTitle:'Group created', inviteFailed:'Could not send the invitation.', updateFailed:'Could not save. Try again.',
  attachment:'File', loading:'Loading…', noFriends:'No friends yet. Search for an ID to send a request.', createGroupNow:'Create group', removeFriend:'Remove friend',
  accepted:'Accepted', declined:'Declined', chatInfo:'Direct messages follow the recipient’s settings; blocking immediately prevents direct messages.', groupInfo:'Pending invitees are not members. In groups, messages from users you block are hidden from you.',
  dataLocal:'SQLite data and uploaded files are stored on this server.', footer:'Apache-2.0 · 尹嘉骐', searchTitle:'Find users on this server', profileHidden:'This field is hidden by the user’s privacy settings.',
  fileUpload:'Upload file', inviteNameRequired:'Enter one or more SparkChat IDs.', onlyServer:'This server only', sent:'Sent', clearAvatar:'Remove avatar',
  account:'Account', identity:'Identity & search', optionalProfile:'Optional profile fields', interactionControl:'Interaction controls', onlineActivity:'Online/recent activity',
  allScope:'Everyone on this server', friendScope:'Friends on this server', closedScope:'Disabled', onlyMeScope:'Only me', noPending:'No pending items.',
  searchUsers:'Search users', myId:'My SparkChat ID', copy:'Copy', copied:'SparkChat ID copied.', startChat:'Start chat', startMessage:'Start a conversation',
  groupInviteMustAccept:'Users must explicitly accept a group invitation to join.', privacyDefaults:'New accounts: ID searchable and server-visible; optional profile fields private; direct messages friends-only; friend requests open to server users; group invites friends-only.',
  saveProfile:'Save profile', savePrivacy:'Save privacy settings', saveFailed:'Could not save.', attachmentInserted:'File reference inserted into the message.', uploadSuccess:'Upload complete.',
  noPendingRequests:'No friend requests.', blockedUsers:'Blocked accounts', outgoing:'Outgoing', incoming:'Incoming', callUsernameRule:'Up to 64 letters, digits, dots, underscores, or hyphens.',
  mediaDownload:'Files are provided as downloads and are not served as executable HTML.', idHidden:'The user has not made their SparkChat ID visible to you.', relationship:'Relationship', noProfile:'User not found or profile not visible.',
  groupInvitationStatus:'Waiting for you to accept', notFriend:'Not friends', isFriend:'Friend', requestPending:'Request sent', onlyCurrentServer:'Only applies on this server.',
  displayName:'Display nickname', profileAvatar:'Avatar image', invitationsNeedConsent:'Invitees must explicitly accept before joining a group.', signInAgain:'Please sign in again.',
  uploading:'Uploading…', callLinkSafety:'Call links always use the fixed HTTPS host call.eg.com.', dataNote:'The server operator can access server data; this version has no end-to-end encryption.',
  inviteNeedsAccept:'Pending invitees are not group members.', allUsers:'Everyone on this server', friendsOnlyLabel:'Friends on this server', meOnly:'Only me',
  idSearchNote:'SparkChat ID visibility and ID search are separate settings.', waiting:'Waiting for a response', groupCreateHint:'Invite friends after creating a group; each person must accept.',
  title:'Title', messageLabel:'Message', friendRequestLabel:'Friend request', groupInviteLabel:'Group invitation', profileFields:'Profile fields', back:'Back',
  chooseFile:'Choose file', accountRule:'IDs cannot be changed after creation; passwords cannot be recovered.', supportNote:'Project support and feedback channels are not configured.',
};

export type TranslationKey = keyof typeof zh;
const dictionaries: Record<Locale, Partial<Record<TranslationKey, string>>> = { 'zh-CN': zh, 'en-US': en };

export function getLocale(): Locale {
  const saved = localStorage.getItem('sparkchat-locale');
  return saved === 'en-US' ? 'en-US' : 'zh-CN';
}

export function setLocale(locale: Locale): void {
  localStorage.setItem('sparkchat-locale', locale);
  document.documentElement.lang = locale;
}

export function t(key: TranslationKey, locale: Locale = getLocale()): string {
  return dictionaries[locale][key] || zh[key];
}

export function formatDate(value: string, locale: Locale = getLocale()): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', month: 'short', day: 'numeric' }).format(new Date(value));
}
