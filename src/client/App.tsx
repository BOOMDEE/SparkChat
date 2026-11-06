import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';
import { ArrowLeft, Check, FileText, Globe2, ImagePlus, LogOut, MessageSquare, Paperclip, PhoneCall, Plus, Search, Send, Settings2, Shield, UserPlus, Users, X } from 'lucide-react';
import { api, ApiFailure } from './api.js';
import { formatDate, getLocale, setLocale, t, type Locale, type TranslationKey } from './i18n.js';

type Visibility = 'all' | 'friends' | 'self';
type Scope = 'all' | 'friends' | 'closed';
type Privacy = {
  idVisibility: Visibility; idDiscoverable: boolean; nicknameVisibility: Visibility; avatarVisibility: Visibility;
  sparkCallVisibility: Visibility; presenceVisibility: Visibility; friendsVisibility: Visibility;
  directMessages: Scope; friendRequests: 'all' | 'closed'; groupInvites: Scope;
};
type SelfUser = { username: string; nickname: string; sparkCallUsername: string | null; avatarUrl: string | null; createdAt: string; privacy: Privacy };
type UserSummary = { username: string | null; nickname: string | null; avatarUrl: string | null; sparkCallUrl: string | null; presence: 'online' | 'recent' | null; isFriend: boolean; friendRequest: 'incoming' | 'outgoing' | null; canMessage: boolean; canSendFriendRequest: boolean; canDiscoverById?: boolean };
type Profile = UserSummary & { canViewProfile?: boolean; friends?: UserSummary[] };
type Conversation = { id: string; kind: 'direct' | 'group'; title: string | null; other: UserSummary | null; createdAt: string; lastMessageAt: string; lastMessage: string };
type ChatMessage = { id: string; body: string; createdAt: string; isMine: boolean; sender: { username: string | null; nickname: string | null; avatarUrl: string | null } };
type FriendRequest = { id: string; direction: 'incoming' | 'outgoing'; username: string | null; nickname: string | null; createdAt: string };
type GroupInvite = { id: string; conversationId: string; title: string; inviter: { username: string | null; nickname: string | null }; createdAt: string };
type BlockedUser = { username: string; nickname: string; createdAt: string };
type Tab = 'home' | 'find' | 'friends' | 'requests' | 'settings';

const errorKeys: Record<string, TranslationKey> = {
  INVALID_CREDENTIALS:'invalidCredentials', USERNAME_TAKEN:'usernameTaken', REQUEST_NOT_ALLOWED:'requestNotAllowed',
  MESSAGE_NOT_ALLOWED:'messageNotAllowed', INVITE_NOT_ALLOWED:'inviteNotAllowed', BLOCKED:'blockedError',
  RATE_LIMITED:'rateLimited', FILE_TOO_LARGE:'fileTooLarge', INVALID_AVATAR_FILE:'invalidAvatar',
  INVALID_FILE_REFERENCE:'invalidFile', NETWORK_ERROR:'networkError', AUTH_REQUIRED:'signInAgain',
  FILE_IN_USE:'fileInUse', GROUP_LIMIT:'groupLimit', NOT_FOUND:'userNotFound', INVALID_INPUT:'genericError',
};
const pendingMediaKey = 'sparkchat.pending-media-cleanups';
function pendingMediaIds(): string[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(pendingMediaKey) || '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)) : [];
  } catch { return []; }
}
function rememberPendingMediaId(id: string) {
  try { window.localStorage.setItem(pendingMediaKey, JSON.stringify([...new Set([...pendingMediaIds(), id])])); } catch { /* cleanup can still be retried by the owner API */ }
}
function forgetPendingMediaId(id: string) {
  try { window.localStorage.setItem(pendingMediaKey, JSON.stringify(pendingMediaIds().filter((value) => value !== id))); } catch { /* no user data is stored here */ }
}
function errorText(error: unknown, locale: Locale): string {
  if (error instanceof ApiFailure) return t(errorKeys[error.code] || 'genericError', locale);
  return t('genericError', locale);
}
function displayName(user: Pick<UserSummary, 'username'|'nickname'> | null | undefined, locale: Locale): string {
  return user?.nickname || user?.username || t('unknownUser', locale);
}
function Avatar({ url, name, size = 'normal' }: { url: string | null | undefined; name: string; size?: 'small'|'normal'|'large' }) {
  return <span className={`avatar avatar-${size}`}>{url ? <img src={url} alt="" /> : <span>{name.trim().slice(0,1).toUpperCase() || 'S'}</span>}</span>;
}
function Button({ children, onClick, kind = 'secondary', disabled = false, title, type = 'button' }: { children: React.ReactNode; onClick?: () => void; kind?: 'primary'|'secondary'|'quiet'|'danger'; disabled?: boolean; title?: string; type?: 'button'|'submit' }) {
  return <button className={`button button-${kind}`} type={type} onClick={onClick} disabled={disabled} title={title}>{children}</button>;
}
function personTitle(person: UserSummary | null, locale: Locale) {
  return displayName(person, locale);
}
function markdownSource(body: string, locale: Locale): string {
  return body.replace(/file<([^<>]*)>/g, (full, url: string) => {
    let parsed: URL;
    try { parsed = new URL(url, window.location.origin); } catch { return full; }
    const local = /^\/api\/media\/[a-f0-9]{32}(?:\?name=[^?&#]*)?$/i.test(url);
    if (!local && !['https:','http:'].includes(parsed.protocol)) return full;
    let name = (local ? parsed.searchParams.get('name') || t('attachment',locale) : null) || parsed.pathname.split('/').filter(Boolean).at(-1) || parsed.hostname || 'file';
    try { name = decodeURIComponent(name); } catch { /* Keep the encoded segment as a safe fallback. */ }
    name = name.replace(/[\[\]`]/g, '').slice(0,70) || 'file';
    const href = url.replace(/[<>]/g, '');
    const label=local?name:`${t('attachment',locale)}: ${name}`;
    return `[${label.replace(/([\\()[\]])/g, '\\$1')}](<${href}>)`;
  });
}
function messagePreview(body: string, locale: Locale): string {
  return body.replace(/file<([^<>]*)>/g,(full,url:string)=>{
    let parsed:URL;try{parsed=new URL(url,window.location.origin);}catch{return t('attachment',locale);}
    const local=/^\/api\/media\/[a-f0-9]{32}(?:\?name=[^?&#]*)?$/i.test(url);
    if(!local&&!['https:','http:'].includes(parsed.protocol))return full;
    let name=(local?parsed.searchParams.get('name'):null)||parsed.pathname.split('/').filter(Boolean).at(-1)||parsed.hostname||t('attachment',locale);
    try{name=decodeURIComponent(name);}catch{/* Keep the encoded segment. */}
    return `${t('attachment',locale)}: ${name.replace(/[\u0000-\u001f<>]/g,'').slice(0,48)||t('attachment',locale)}`;
  }).replace(/\s+/g,' ').trim().slice(0,80);
}
function MarkdownBody({ body, locale }: { body: string; locale:Locale }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]} components={{
    a: ({ href, children }) => {
      const isLocalFile = Boolean(href && /^\/api\/media\/[a-f0-9]{32}(?:\?name=[^?&#]*)?$/i.test(href));
      return <a className={isLocalFile ? 'file-chip' : undefined} href={href} target={isLocalFile ? undefined : '_blank'} rel={isLocalFile ? undefined : 'noopener noreferrer'}>{isLocalFile && <FileText size={14} />}{children}</a>;
    },
  }}>{markdownSource(body,locale)}</ReactMarkdown>;
}

export function App() {
  const [locale, setCurrentLocale] = useState<Locale>(getLocale());
  const [user, setUser] = useState<SelfUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('home');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [friends, setFriends] = useState<UserSummary[]>([]);
  const [friendRequests, setFriendRequests] = useState<FriendRequest[]>([]);
  const [groupInvites, setGroupInvites] = useState<GroupInvite[]>([]);
  const [blocked, setBlocked] = useState<BlockedUser[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [searchText, setSearchText] = useState('');
  const [results, setResults] = useState<UserSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [messageText, setMessageText] = useState('');
  const [groupTitle, setGroupTitle] = useState('');
  const [showGroupForm, setShowGroupForm] = useState(false);
  const [showInviteForm, setShowInviteForm] = useState(false);
  const [inviteNames, setInviteNames] = useState('');
  const [profileForm, setProfileForm] = useState({ nickname: '', sparkCallUsername: '' });
  const [privacy, setPrivacy] = useState<Privacy | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  const selectedConversation = useMemo(() => conversations.find((c) => c.id === selectedId) || null, [conversations, selectedId]);

  const announce = (message: string) => { setNotice(message); setError(''); window.setTimeout(() => setNotice(''), 3500); };
  const report = (cause: unknown) => { setError(errorText(cause, locale)); setNotice(''); };

  const refreshData = useCallback(async () => {
    if (!user) return;
    try {
      const [c, f, r, g, b, me] = await Promise.all([
        api<{conversations: Conversation[]}>('/api/conversations'),
        api<{friends: UserSummary[]}>('/api/friends'),
        api<{requests: FriendRequest[]}>('/api/friend-requests'),
        api<{invites: GroupInvite[]}>('/api/group-invites'),
        api<{blocks: BlockedUser[]}>('/api/blocks'),
        api<{user: SelfUser}>('/api/me'),
      ]);
      setConversations(c.conversations); setFriends(f.friends); setFriendRequests(r.requests); setGroupInvites(g.invites); setBlocked(b.blocks);
      setUser(me.user); setProfileForm({ nickname: me.user.nickname, sparkCallUsername: me.user.sparkCallUsername || '' }); setPrivacy(me.user.privacy);
    } catch (cause) { if (cause instanceof ApiFailure && cause.status === 401) { setUser(null); setError(t('signInAgain', locale)); } }
  }, [user?.username, locale]);

  useEffect(() => {
    document.documentElement.lang = locale;
    if (!user) {
      api<{user: SelfUser | null}>('/api/auth/me').then((result) => {
        setUser(result.user);
        if (result.user) { setProfileForm({ nickname: result.user.nickname, sparkCallUsername: result.user.sparkCallUsername || '' }); setPrivacy(result.user.privacy); }
      }).catch(() => {}).finally(() => setAuthLoading(false));
    }
  }, [locale]);

  useEffect(() => { if (user) void refreshData(); }, [user?.username, refreshData]);
  useEffect(() => {
    if (!user) return;
    let processing = false;
    const retry = async () => {
      if (processing) return;
      processing = true;
      for (const id of pendingMediaIds()) {
        try { await api(`/api/media/${id}`, { method:'DELETE' }); forgetPendingMediaId(id); }
        catch (cause) { if (cause instanceof ApiFailure && cause.code === 'NOT_FOUND') forgetPendingMediaId(id); }
      }
      processing = false;
    };
    void retry();
    const timer = window.setInterval(() => { void retry(); }, 60_000);
    return () => { window.clearInterval(timer); };
  }, [user?.username]);
  useEffect(() => {
    if (!user) return;
    const timer = window.setInterval(() => {
      api<{conversations: Conversation[]}>('/api/conversations').then((r) => setConversations(r.conversations)).catch(() => {});
      api<{friends: UserSummary[]}>('/api/friends').then((r) => setFriends(r.friends)).catch(() => {});
      api<{requests: FriendRequest[]}>('/api/friend-requests').then((r) => setFriendRequests(r.requests)).catch(() => {});
      api<{invites: GroupInvite[]}>('/api/group-invites').then((r) => setGroupInvites(r.invites)).catch(() => {});
      if (selectedId) api<{messages: ChatMessage[]}>(`/api/conversations/${selectedId}/messages`).then((r) => setMessages(r.messages)).catch(() => {});
    }, 3500);
    return () => window.clearInterval(timer);
  }, [user?.username, selectedId]);
  useEffect(() => {
    if (!selectedId) { setMessages([]); return; }
    api<{messages: ChatMessage[]}>(`/api/conversations/${selectedId}/messages`).then((r) => setMessages(r.messages)).catch((cause) => { if (cause instanceof ApiFailure && cause.status === 404) setMessages([]); });
  }, [selectedId]);
  useEffect(() => {
    if (tab !== 'find' || searchText.trim().length < 3) { setResults([]); return; }
    const timer = window.setTimeout(() => api<{users: UserSummary[]}>(`/api/users?q=${encodeURIComponent(searchText.trim())}`).then((r) => setResults(r.users)).catch(() => setResults([])), 250);
    return () => window.clearTimeout(timer);
  }, [searchText, tab]);
  useEffect(() => { if (conversations.length && !selectedId && tab === 'home') setSelectedId(conversations[0].id); }, [conversations, selectedId, tab]);

  function changeLocale() {
    const next = locale === 'zh-CN' ? 'en-US' : 'zh-CN'; setLocale(next); setCurrentLocale(next);
  }
  async function login(form: { username: string; nickname?: string; password: string; sparkCallUsername?: string }, signup: boolean) {
    setBusy(true); setError('');
    try {
      const response = signup
        ? await api<{user: SelfUser}>('/api/auth/register', { method:'POST', body:form })
        : await api<{user: SelfUser}>('/api/auth/login', { method:'POST', body:{ username:form.username, password:form.password } });
      setUser(response.user); setProfileForm({ nickname:response.user.nickname, sparkCallUsername:response.user.sparkCallUsername || '' }); setPrivacy(response.user.privacy); setTab('home');
      announce(t(signup ? 'accountCreated' : 'welcomeBack', locale));
    } catch (cause) { report(cause); }
    finally { setBusy(false); setAuthLoading(false); }
  }
  async function logout() {
    try { await api('/api/auth/session',{method:'DELETE'}); } catch {}
    setUser(null); setConversations([]); setFriends([]); setMessages([]); setSelectedId(null); setProfile(null); setTab('home');
  }
  async function openProfile(person: UserSummary) {
    setProfile(person);
    if (person.username) {
      try { const result = await api<{profile: Profile}>(`/api/users/${encodeURIComponent(person.username)}`); setProfile(result.profile); }
      catch { /* Keep the server-filtered summary visible. */ }
    }
  }
  async function openDirect(person: UserSummary) {
    if (!person.username) return;
    try {
      const result = await api<{conversationId: string}>('/api/conversations/direct',{method:'POST',body:{username:person.username}});
      await refreshData(); setSelectedId(result.conversationId); setTab('home'); setProfile(null);
    } catch (cause) { report(cause); }
  }
  async function sendFriendRequest(person: UserSummary) {
    if (!person.username) return;
    try { await api('/api/friend-requests',{method:'POST',body:{username:person.username}}); await refreshData(); announce(t('requestSent',locale)); }
    catch (cause) { report(cause); }
  }
  async function blockPerson(person: UserSummary) {
    if (!person.username) return;
    try { await api('/api/blocks',{method:'POST',body:{username:person.username}}); await refreshData(); setProfile(null); announce(t('blockedSuccess',locale)); }
    catch (cause) { report(cause); }
  }
  async function unblockPerson(username: string) {
    try { await api(`/api/blocks/${encodeURIComponent(username)}`,{method:'DELETE'}); await refreshData(); announce(t('unblockedSuccess',locale)); }
    catch (cause) { report(cause); }
  }
  async function removeFriend(username: string) {
    try { await api(`/api/friends/${encodeURIComponent(username)}`,{method:'DELETE'}); await refreshData(); setProfile(null); announce(t('friendRemoved',locale)); }
    catch (cause) { report(cause); }
  }
  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    if (!selectedId || !messageText.trim()) return;
    const body = messageText; setMessageText('');
    try { await api(`/api/conversations/${selectedId}/messages`,{method:'POST',body:{body}}); const result=await api<{messages:ChatMessage[]}>(`/api/conversations/${selectedId}/messages`); setMessages(result.messages); await refreshData(); }
    catch (cause) { setMessageText(body); report(cause); }
  }
  async function uploadAttachment(file?: File) {
    if (!file) return;
    const mediaId = crypto.randomUUID().replaceAll('-','').toLowerCase();
    const form = new FormData(); form.append('purpose','attachment'); form.append('file',file); form.append('mediaId',mediaId);
    try {
      const result = await api<{url:string}>('/api/media',{method:'POST',form});
      setMessageText((current) => `${current}${current.trim() ? '\n' : ''}file<${result.url}>\n`);
      announce(t('attachmentInserted',locale));
    } catch (cause) { try { await api(`/api/media/${mediaId}`,{method:'DELETE'}); } catch { rememberPendingMediaId(mediaId); } report(cause); }
    finally { if (fileInput.current) fileInput.current.value=''; }
  }
  async function uploadAvatar(file?: File) {
    if (!file || !user) return;
    const mediaId = crypto.randomUUID().replaceAll('-','').toLowerCase();
    const form = new FormData(); form.append('purpose','avatar'); form.append('file',file); form.append('mediaId',mediaId);
    setBusy(true);
    try { await api('/api/media',{method:'POST',form}); await refreshData(); announce(t('uploadSuccess',locale)); }
    catch (cause) { try { await api(`/api/media/${mediaId}`,{method:'DELETE'}); } catch { rememberPendingMediaId(mediaId); } report(cause); }
    finally { setBusy(false); if (avatarInput.current) avatarInput.current.value=''; }
  }
  async function removeAvatar() {
    try { await api('/api/me',{method:'PATCH',body:{avatarMediaId:null}}); await refreshData(); announce(t('removeAvatar',locale)); }
    catch (cause) { report(cause); }
  }
  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    try { const result=await api<{user:SelfUser}>('/api/me',{method:'PATCH',body:{nickname:profileForm.nickname,sparkCallUsername:profileForm.sparkCallUsername}}); setUser(result.user); await refreshData(); announce(t('saved',locale)); }
    catch (cause) { report(cause); }
  }
  async function savePrivacy(event: FormEvent) {
    event.preventDefault(); if (!privacy) return;
    try { const result=await api<{privacy:Privacy}>('/api/me/privacy',{method:'PATCH',body:privacy}); setPrivacy(result.privacy); await refreshData(); announce(t('saved',locale)); }
    catch (cause) { report(cause); }
  }
  async function createGroup(event: FormEvent) {
    event.preventDefault();
    if (!groupTitle.trim()) { setError(t('enterGroupName',locale)); return; }
    try { const result=await api<{conversationId:string}>('/api/groups',{method:'POST',body:{title:groupTitle.trim()}}); setGroupTitle(''); setShowGroupForm(false); await refreshData(); setSelectedId(result.conversationId); setTab('home'); announce(t('createdGroup',locale)); }
    catch (cause) { report(cause); }
  }
  async function sendInvites(event: FormEvent) {
    event.preventDefault();
    if (!selectedId) return;
    const usernames=[...new Set(inviteNames.split(/[\s,，;；]+/).map((s)=>s.trim()).filter(Boolean))];
    if (!usernames.length) { setError(t('inviteNameRequired',locale)); return; }
    try { await api(`/api/groups/${selectedId}/invites`,{method:'POST',body:{usernames}}); setInviteNames(''); setShowInviteForm(false); announce(t('inviteSent',locale)); await refreshData(); }
    catch (cause) { report(cause); }
  }
  async function respondFriend(request: FriendRequest, action: 'accept'|'decline') {
    try { await api(`/api/friend-requests/${request.id}/${action}`,{method:'POST'}); await refreshData(); announce(t(action==='accept'?'friendAccepted':'requestDeclined',locale)); }
    catch (cause) { report(cause); }
  }
  async function respondInvite(invite: GroupInvite, action: 'accept'|'decline') {
    try {
      const result=await api<{conversationId:string|null}>(`/api/group-invites/${invite.id}/${action}`,{method:'POST'});
      await refreshData();
      if (action==='accept' && result.conversationId) { setSelectedId(result.conversationId); setTab('home'); announce(t('inviteAccepted',locale)); }
      else announce(t('inviteDeclined',locale));
    } catch (cause) { report(cause); }
  }
  async function blockCurrentConversation() {
    if (!selectedConversation?.id) return;
    try { await api(`/api/conversations/${selectedConversation.id}/block`,{method:'POST'}); setSelectedId(null); await refreshData(); announce(t('blockedSuccess',locale)); }
    catch (cause) { report(cause); }
  }

  if (authLoading) return <div className="loading-screen">{t('loading',locale)}</div>;
  if (!user) return <AuthScreen locale={locale} onLocale={changeLocale} onSubmit={login} busy={busy} error={error} />;

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand-lockup"><span className="brand-mark">S</span><span>{t('brand',locale)}</span><span className="server-badge">{t('onlyServer',locale)}</span></div>
      <div className="sidebar-user"><Avatar url={user.avatarUrl} name={user.nickname} size="small" /><div className="sidebar-user-copy"><strong>{user.nickname}</strong><span>@{user.username}</span></div></div>
      <nav className="main-nav" aria-label={t('home',locale)}>
        <NavButton icon={<MessageSquare size={17}/>} label={t('home',locale)} active={tab==='home'} onClick={()=>setTab('home')} count={0}/>
        <NavButton icon={<Search size={17}/>} label={t('findPeople',locale)} active={tab==='find'} onClick={()=>setTab('find')} />
        <NavButton icon={<Users size={17}/>} label={t('friends',locale)} active={tab==='friends'} onClick={()=>setTab('friends')} count={friends.length}/>
        <NavButton icon={<UserPlus size={17}/>} label={t('requests',locale)} active={tab==='requests'} onClick={()=>setTab('requests')} count={friendRequests.filter((r)=>r.direction==='incoming').length+groupInvites.length}/>
      </nav>
      <div className="sidebar-section-head"><span>{t('home',locale)}</span><button className="icon-button" onClick={()=>setShowGroupForm((v)=>!v)} aria-label={t('newGroup',locale)} title={t('newGroup',locale)}><Plus size={16}/></button></div>
      {showGroupForm && <form className="mini-create-form" onSubmit={createGroup}><input autoFocus value={groupTitle} onChange={(e)=>setGroupTitle(e.target.value)} placeholder={t('groupNamePlaceholder',locale)} maxLength={80}/><div><Button kind="primary" type="submit">{t('create',locale)}</Button><Button onClick={()=>setShowGroupForm(false)}>{t('cancel',locale)}</Button></div></form>}
      <div className="conversation-list">
        {conversations.map((conversation)=><button key={conversation.id} className={`conversation-item ${selectedId===conversation.id?'selected':''}`} onClick={()=>{setSelectedId(conversation.id);setTab('home');setProfile(null);}}>
          <Avatar url={conversation.kind==='direct'?conversation.other?.avatarUrl:null} name={conversation.kind==='group'?(conversation.title||'G'):personTitle(conversation.other,locale)} size="small" />
          <span className="conversation-copy"><strong>{conversation.kind==='group'?conversation.title:personTitle(conversation.other,locale)}</strong><small>{conversation.lastMessage?messagePreview(conversation.lastMessage,locale):(conversation.kind==='group'?t('group',locale):t('direct',locale))}</small></span>
          {conversation.kind==='group'&&<span className="kind-dot">G</span>}
        </button>)}
        {!conversations.length&&<p className="sidebar-empty">{t('noConversation',locale)}</p>}
      </div>
      <div className="sidebar-bottom">
        <NavButton icon={<Settings2 size={17}/>} label={t('settings',locale)} active={tab==='settings'} onClick={()=>{setTab('settings');setProfile(null);}} />
        <div className="sidebar-actions"><button className="icon-button" onClick={changeLocale} title={t('language',locale)} aria-label={t('language',locale)}><Globe2 size={16}/><span>{locale==='zh-CN'?'中':'EN'}</span></button><button className="icon-button" onClick={logout} title={t('signOut',locale)} aria-label={t('signOut',locale)}><LogOut size={16}/></button></div>
      </div>
    </aside>

    <main className="main-area">
      {(error||notice)&&<div className={`toast ${error?'toast-error':'toast-notice'}`} role="status"><span>{error||notice}</span><button onClick={()=>{setError('');setNotice('');}} aria-label={t('cancel',locale)}><X size={15}/></button></div>}
      {tab==='home'&&<section className="chat-layout">
        {selectedConversation ? <>
          <header className="chat-header">
            <div className="header-person">
              <button className="mobile-back icon-button" onClick={()=>setSelectedId(null)} aria-label={t('back',locale)}><ArrowLeft size={18}/></button>
              <Avatar url={selectedConversation.kind==='direct'?selectedConversation.other?.avatarUrl:null} name={selectedConversation.kind==='group'?(selectedConversation.title||'G'):personTitle(selectedConversation.other,locale)} size="normal" />
              <div><h1>{selectedConversation.kind==='group'?selectedConversation.title:personTitle(selectedConversation.other,locale)}</h1><p>{selectedConversation.kind==='group'?t('groupInfo',locale):selectedConversation.other?.presence=== 'online'?t('online',locale):selectedConversation.other?.presence==='recent'?t('recentlyActive',locale):t('direct',locale)}</p></div>
            </div>
            <div className="header-actions">
              {selectedConversation.kind==='group'&&<Button onClick={()=>setShowInviteForm((v)=>!v)}><UserPlus size={15}/>{t('invitePeople',locale)}</Button>}
              {selectedConversation.kind==='direct'&&<Button kind="quiet" onClick={blockCurrentConversation} title={t('block',locale)}><Shield size={16}/><span className="desktop-only">{t('block',locale)}</span></Button>}
            </div>
          </header>
          {showInviteForm&&selectedConversation.kind==='group'&&<form className="invite-strip" onSubmit={sendInvites}><input value={inviteNames} onChange={(e)=>setInviteNames(e.target.value)} placeholder={t('inviteHint',locale)}/><Button kind="primary" type="submit">{t('invite',locale)}</Button><Button onClick={()=>setShowInviteForm(false)}>{t('cancel',locale)}</Button></form>}
          <div className="messages-area" aria-live="polite">
            {messages.length===0?<div className="empty-state"><div className="empty-icon"><MessageSquare size={24}/></div><h2>{t('noMessages',locale)}</h2><p>{selectedConversation.kind==='group'?t('groupInfo',locale):t('chatInfo',locale)}</p></div>:messages.map((item)=><article key={item.id} className={`message-row ${item.isMine?'mine':''}`}>
              {!item.isMine&&<Avatar url={item.sender.avatarUrl} name={displayName(item.sender,locale)} size="small"/>}
              <div className="message-content"><div className="message-meta">{!item.isMine&&<strong>{displayName(item.sender,locale)}</strong>}<time dateTime={item.createdAt}>{formatDate(item.createdAt,locale)}</time></div><div className="message-bubble"><MarkdownBody body={item.body} locale={locale}/></div></div>
            </article>)}
          </div>
          <form className="composer" onSubmit={sendMessage}>
            <textarea value={messageText} onChange={(e)=>setMessageText(e.target.value)} placeholder={t('messagePlaceholder',locale)} maxLength={10000} rows={3} onKeyDown={(e)=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();void sendMessage(e as unknown as FormEvent);}}}/>
            <div className="composer-toolbar"><span className="composer-hint">{t('safeMarkdown',locale)}</span><div><input ref={fileInput} type="file" className="visually-hidden" onChange={(e)=>void uploadAttachment(e.target.files?.[0])}/><Button onClick={()=>fileInput.current?.click()} title={t('attach',locale)}><Paperclip size={16}/></Button><Button kind="primary" type="submit" disabled={!messageText.trim()}><Send size={15}/>{t('send',locale)}</Button></div></div>
          </form>
        </>:<div className="empty-state home-empty"><div className="empty-icon"><MessageSquare size={24}/></div><h2>{t('brand',locale)}</h2><p>{t('noConversation',locale)}</p><Button kind="primary" onClick={()=>setTab('find')}><Search size={16}/>{t('findPeople',locale)}</Button></div>}
      </section>}

      {tab==='find'&&<section className="page-view">
        <PageHeader eyebrow={t('onlyServer',locale)} title={t('searchTitle',locale)} subtitle={t('idSearchNote',locale)} />
        <div className="search-box"><Search size={18}/><input autoFocus value={searchText} onChange={(e)=>setSearchText(e.target.value)} placeholder={t('searchHint',locale)}/></div>
        {searchText.trim().length<3?<p className="muted-helper">{t('searchMin',locale)}</p>:<div className="people-list">{results.map((person,i)=><PersonRow key={`${person.username}-${i}`} person={person} locale={locale} onOpen={()=>void openProfile(person)} onMessage={()=>void openDirect(person)} onRequest={()=>void sendFriendRequest(person)}/>) }{!results.length&&<EmptyInline>{t('noResults',locale)}</EmptyInline>}</div>}
      </section>}

      {tab==='friends'&&<section className="page-view"><PageHeader eyebrow={t('onlyServer',locale)} title={t('friends',locale)} subtitle={t('directInfo',locale)}/>
        {friends.length?<div className="people-list">{friends.map((person,i)=><PersonRow key={`${person.username}-${i}`} person={person} locale={locale} onOpen={()=>void openProfile(person)} onMessage={()=>void openDirect(person)} onRequest={()=>void sendFriendRequest(person)} friend onRemove={()=>person.username&&void removeFriend(person.username)}/>)}</div>:<EmptyBlock title={t('noFriends',locale)} action={<Button kind="primary" onClick={()=>setTab('find')}><Search size={15}/>{t('findPeople',locale)}</Button>}/>}
      </section>}

      {tab==='requests'&&<section className="page-view"><PageHeader eyebrow={t('onlyServer',locale)} title={t('requests',locale)} subtitle={t('groupInviteMustAccept',locale)}/>
        <div className="request-columns"><div className="panel-card"><div className="panel-title"><UserPlus size={17}/><h2>{t('incomingRequests',locale)}</h2></div>
          {friendRequests.filter((r)=>r.direction==='incoming').length?friendRequests.filter((r)=>r.direction==='incoming').map((request)=>{const label=request.nickname||request.username||t('unknownUser',locale);return <div className="request-row" key={request.id}><Avatar url={null} name={label} size="small"/><div className="request-copy"><strong>{label}</strong><small>{request.username?`@${request.username}`:t('profileHidden',locale)}</small></div><Button kind="primary" onClick={()=>void respondFriend(request,'accept')}><Check size={15}/>{t('accept',locale)}</Button><Button kind="quiet" onClick={()=>void respondFriend(request,'decline')}><X size={15}/>{t('decline',locale)}</Button></div>}):<EmptyInline>{t('noPendingRequests',locale)}</EmptyInline>}
          {friendRequests.filter((r)=>r.direction==='outgoing').map((request)=>{const label=request.nickname||request.username||t('unknownUser',locale);return <div className="request-row request-outgoing" key={request.id}><Avatar url={null} name={label} size="small"/><div className="request-copy"><strong>{label}</strong><small>{request.username?`@${request.username}`:t('profileHidden',locale)}</small></div><span className="status-pill">{t('pending',locale)}</span></div>})}
        </div><div className="panel-card"><div className="panel-title"><Users size={17}/><h2>{t('groupInvitations',locale)}</h2></div>
          {groupInvites.length?groupInvites.map((invite)=><div className="request-row invite-row" key={invite.id}><span className="group-mini-icon"><Users size={16}/></span><div className="request-copy"><strong>{invite.title}</strong><small>{t('invitedBy',locale)} {invite.inviter.nickname||invite.inviter.username||t('unknownUser',locale)}</small></div><Button kind="primary" onClick={()=>void respondInvite(invite,'accept')}><Check size={15}/>{t('accept',locale)}</Button><Button kind="quiet" onClick={()=>void respondInvite(invite,'decline')}><X size={15}/>{t('decline',locale)}</Button></div>):<EmptyInline>{t('noRequests',locale)}</EmptyInline>}
        </div></div>
        {friendRequests.filter((r)=>r.direction==='outgoing').length>0&&<p className="note-line">{t('outgoingRequests',locale)} · {t('pending',locale)}</p>}
      </section>}

      {tab==='settings'&&<section className="page-view settings-view"><PageHeader eyebrow={t('account',locale)} title={t('settings',locale)} subtitle={t('privacyDefaults',locale)}/>
        <div className="settings-grid">
          <form className="panel-card settings-card" onSubmit={saveProfile}><div className="panel-title"><Users size={17}/><h2>{t('profileSettings',locale)}</h2></div>
            <div className="profile-preview"><Avatar url={user.avatarUrl} name={user.nickname} size="large"/><div><strong>{user.nickname}</strong><small>@{user.username}</small></div><input ref={avatarInput} className="visually-hidden" type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={(e)=>void uploadAvatar(e.target.files?.[0])}/><Button onClick={()=>avatarInput.current?.click()} disabled={busy}><ImagePlus size={15}/>{t('uploadAvatar',locale)}</Button>{user.avatarUrl&&<Button kind="quiet" onClick={()=>void removeAvatar()} disabled={busy}><X size={14}/>{t('removeAvatar',locale)}</Button>}</div>
            <p className="form-help">{t('imageMetaNote',locale)}</p>
            <label className="field-label">{t('id',locale)}<input value={user.username} readOnly/><small>{t('accountRules',locale)}</small></label>
            <label className="field-label">{t('nickname',locale)}<input value={profileForm.nickname} maxLength={40} onChange={(e)=>setProfileForm({...profileForm,nickname:e.target.value})} required/></label>
            <label className="field-label">{t('sparkCallUsername',locale)}<input value={profileForm.sparkCallUsername} maxLength={64} placeholder={t('callPlaceholder',locale)} onChange={(e)=>setProfileForm({...profileForm,sparkCallUsername:e.target.value})}/><small>{t('sparkCallHint',locale)} {t('callUsernameRule',locale)}</small></label>
            <Button kind="primary" type="submit"><Check size={15}/>{t('saveProfile',locale)}</Button>
          </form>
          <form className="panel-card settings-card" onSubmit={savePrivacy}><div className="panel-title"><Shield size={17}/><h2>{t('privacySettings',locale)}</h2></div>
            {privacy&&<>
              <h3 className="settings-subhead">{t('identity',locale)}</h3>
              <SelectRow label={t('idVisibility',locale)} value={privacy.idVisibility} options={['all','friends','self']} locale={locale} onChange={(v)=>setPrivacy({...privacy,idVisibility:v as Visibility})}/>
              <label className="toggle-row"><span><strong>{t('idDiscoverability',locale)}</strong><small>{t('idSearchNote',locale)}</small></span><input type="checkbox" checked={privacy.idDiscoverable} onChange={(e)=>setPrivacy({...privacy,idDiscoverable:e.target.checked})}/></label>
              <h3 className="settings-subhead">{t('optionalProfile',locale)}</h3>
              <SelectRow label={t('nicknameVisibility',locale)} value={privacy.nicknameVisibility} options={['all','friends','self']} locale={locale} onChange={(v)=>setPrivacy({...privacy,nicknameVisibility:v as Visibility})}/>
              <SelectRow label={t('avatarVisibility',locale)} value={privacy.avatarVisibility} options={['all','friends','self']} locale={locale} onChange={(v)=>setPrivacy({...privacy,avatarVisibility:v as Visibility})}/>
              <SelectRow label={t('callUsername',locale)} value={privacy.sparkCallVisibility} options={['all','friends','self']} locale={locale} onChange={(v)=>setPrivacy({...privacy,sparkCallVisibility:v as Visibility})}/>
              <SelectRow label={t('presence',locale)} value={privacy.presenceVisibility} options={['all','friends','self']} locale={locale} onChange={(v)=>setPrivacy({...privacy,presenceVisibility:v as Visibility})}/>
              <SelectRow label={t('friendsList',locale)} value={privacy.friendsVisibility} options={['all','friends','self']} locale={locale} onChange={(v)=>setPrivacy({...privacy,friendsVisibility:v as Visibility})}/>
              <h3 className="settings-subhead">{t('interactionControl',locale)}</h3>
              <SelectRow label={t('directMessages',locale)} value={privacy.directMessages} options={['all','friends','closed']} locale={locale} onChange={(v)=>setPrivacy({...privacy,directMessages:v as Scope})}/>
              <SelectRow label={t('friendRequests',locale)} value={privacy.friendRequests} options={['all','closed']} locale={locale} onChange={(v)=>setPrivacy({...privacy,friendRequests:v as 'all'|'closed'})}/>
              <SelectRow label={t('groupInvites',locale)} value={privacy.groupInvites} options={['all','friends','closed']} locale={locale} onChange={(v)=>setPrivacy({...privacy,groupInvites:v as Scope})}/>
              <Button kind="primary" type="submit"><Check size={15}/>{t('savePrivacy',locale)}</Button>
            </>}
          </form>
          <div className="panel-card settings-card"><div className="panel-title"><Shield size={17}/><h2>{t('blockedList',locale)}</h2></div>
            {blocked.length?blocked.map((person)=><div className="blocked-row" key={person.username}><div><strong>{person.nickname||person.username}</strong><small>@{person.username}</small></div><Button onClick={()=>void unblockPerson(person.username)}>{t('unblock',locale)}</Button></div>):<EmptyInline>{t('noBlocks',locale)}</EmptyInline>}
            <div className="notice-card"><strong>{t('privacyHelp',locale)}</strong><p>{t('blockInfo',locale)}</p></div>
          </div>
          <div className="panel-card settings-card info-card"><div className="panel-title"><Shield size={17}/><h2>{t('dataLocal',locale)}</h2></div><p>{t('serverPrivacy',locale)}</p><p>{t('safeMarkdown',locale)}</p><p>{t('fileRefHelp',locale)}</p><p>{t('accountRecovery',locale)}</p><p>{t('footer',locale)}</p></div>
        </div>
      </section>}
    </main>

    {profile&&tab!=='settings'&&<aside className="profile-drawer"><div className="drawer-header"><span>{t('profile',locale)}</span><button className="icon-button" onClick={()=>setProfile(null)} aria-label={t('cancel',locale)}><X size={17}/></button></div>
      <div className="drawer-profile"><Avatar url={profile.avatarUrl} name={displayName(profile,locale)} size="large"/><h2>{displayName(profile,locale)}</h2>{profile.username&&<span className="handle">@{profile.username}</span>}{!profile.username&&<span className="handle">{t('idHidden',locale)}</span>}
        {profile.presence&&<span className="presence-pill"><i className={profile.presence==='online'?'presence-online':''}/>{t(profile.presence==='online'?'online':'recentlyActive',locale)}</span>}
      </div>
      <div className="drawer-actions">
        {profile.sparkCallUrl&&<a className="button button-primary call-link" href={profile.sparkCallUrl} target="_blank" rel="noopener noreferrer"><PhoneCall size={15}/>{t('callInSparkCall',locale)}</a>}
        {profile.canMessage&&<Button kind="primary" onClick={()=>void openDirect(profile)}><MessageSquare size={15}/>{t('message',locale)}</Button>}
        {profile.canSendFriendRequest&&<Button onClick={()=>void sendFriendRequest(profile)}><UserPlus size={15}/>{t('addFriend',locale)}</Button>}
        {profile.friendRequest==='outgoing'&&<span className="status-pill">{t('requestPending',locale)}</span>}
        {profile.username&&<Button kind="danger" onClick={()=>void blockPerson(profile)}><Shield size={15}/>{t('block',locale)}</Button>}
        {profile.isFriend&&profile.username&&<Button kind="quiet" onClick={()=>void removeFriend(profile.username!)}>{t('removeFriend',locale)}</Button>}
      </div>
      {profile.friends&&<div className="drawer-friends"><h3>{t('friends',locale)} · {profile.friends.length}</h3>{profile.friends.length?profile.friends.map((friend,i)=><button key={`${friend.username}-${i}`} onClick={()=>void openProfile(friend)}><Avatar url={friend.avatarUrl} name={displayName(friend,locale)} size="small"/><span>{displayName(friend,locale)}</span></button>):<p>{t('noFriends',locale)}</p>}</div>}
      <div className="drawer-footnote">{t('onlyCurrentServer',locale)}</div>
    </aside>}
  </div>;
}

function NavButton({ icon, label, active, onClick, count=0 }: { icon: React.ReactNode; label: string; active: boolean; onClick: () => void; count?: number }) {
  return <button className={`nav-button ${active?'active':''}`} onClick={onClick}>{icon}<span>{label}</span>{count>0&&<small className="nav-count">{count}</small>}</button>;
}
function PageHeader({ eyebrow, title, subtitle }: { eyebrow:string; title:string; subtitle:string }) {
  return <header className="page-header"><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{subtitle}</p></header>;
}
function EmptyInline({children}:{children:React.ReactNode}) { return <p className="empty-inline">{children}</p>; }
function EmptyBlock({title,action}:{title:string;action?:React.ReactNode}) { return <div className="empty-block"><Users size={24}/><p>{title}</p>{action}</div>; }
function PersonRow({person,locale,onOpen,onMessage,onRequest,friend=false,onRemove}:{person:UserSummary;locale:Locale;onOpen:()=>void;onMessage:()=>void;onRequest:()=>void;friend?:boolean;onRemove?:()=>void}) {
  return <div className="person-row"><button className="person-main" onClick={onOpen}><Avatar url={person.avatarUrl} name={displayName(person,locale)}/><span className="person-name"><strong>{displayName(person,locale)}</strong><small>{person.username?`@${person.username}`:t('profileHidden',locale)}</small></span>{person.presence&&<span className="presence-pill"><i className={person.presence==='online'?'presence-online':''}/>{t(person.presence==='online'?'online':'recentlyActive',locale)}</span>}</button><div className="person-actions">{person.canMessage&&<Button onClick={onMessage}><MessageSquare size={15}/>{t('message',locale)}</Button>}{person.canSendFriendRequest&&<Button onClick={onRequest}><UserPlus size={15}/>{t('addFriend',locale)}</Button>}{person.friendRequest==='outgoing'&&<span className="status-pill">{t('requestPending',locale)}</span>}{friend&&onRemove&&person.username&&<Button kind="quiet" onClick={onRemove}>{t('removeFriend',locale)}</Button>}</div></div>;
}
function SelectRow({label,value,options,locale,onChange}:{label:string;value:string;options:string[];locale:Locale;onChange:(value:string)=>void}) {
  const labelFor = (option:string) => option==='all'?t('allServer',locale):option==='friends'?t('friendsServer',locale):option==='self'?t('selfOnly',locale):t('closedScope',locale);
  return <label className="select-row"><span>{label}</span><select value={value} onChange={(e)=>onChange(e.target.value)}>{options.map((option)=><option value={option} key={option}>{labelFor(option)}</option>)}</select></label>;
}

function AuthScreen({locale,onLocale,onSubmit,busy,error}:{locale:Locale;onLocale:()=>void;onSubmit:(form:{username:string;nickname?:string;password:string;sparkCallUsername?:string},signup:boolean)=>Promise<void>;busy:boolean;error:string}) {
  const [signup,setSignup]=useState(false);
  const [username,setUsername]=useState(''); const [nickname,setNickname]=useState(''); const [password,setPassword]=useState(''); const [sparkCallUsername,setSparkCallUsername]=useState('');
  function submit(event:FormEvent){event.preventDefault();void onSubmit({username,nickname,password,sparkCallUsername},signup);}
  return <div className="auth-shell"><div className="auth-top"><div className="brand-lockup"><span className="brand-mark">S</span><span>SparkChat</span></div><button className="language-switch" onClick={onLocale}><Globe2 size={16}/>{locale==='zh-CN'?'English':'简体中文'}</button></div>
    <main className="auth-main"><div className="auth-card"><div className="auth-monogram">S</div><div className="eyebrow">{t('onlyServer',locale)}</div><h1>{t(signup?'createAccount':'welcomeBack',locale)}</h1><p className="auth-subtitle">{signup?t('accountRules',locale):t('signIn',locale)}</p>
      <form onSubmit={submit} className="auth-form"><label className="field-label">{t('id',locale)}<input value={username} onChange={(e)=>setUsername(e.target.value)} minLength={3} maxLength={32} pattern="[A-Za-z0-9_]+" autoComplete="username" placeholder={t('usernamePlaceholder',locale)} required/></label>
        {signup&&<label className="field-label">{t('nickname',locale)}<input value={nickname} onChange={(e)=>setNickname(e.target.value)} maxLength={40} autoComplete="nickname" placeholder={t('nicknamePlaceholder',locale)} required/></label>}
        <label className="field-label">{t('password',locale)}<input value={password} onChange={(e)=>setPassword(e.target.value)} type="password" minLength={signup?12:1} maxLength={128} autoComplete={signup?'new-password':'current-password'} placeholder={t('passwordPlaceholder',locale)} required/><small>{t('passwordHint',locale)}</small></label>
        {signup&&<label className="field-label">{t('sparkCallUsername',locale)}<input value={sparkCallUsername} onChange={(e)=>setSparkCallUsername(e.target.value)} maxLength={64} placeholder={t('callPlaceholder',locale)}/><small>{t('sparkCallHint',locale)}</small></label>}
        {error&&<div className="form-error" role="alert">{error}</div>}
        <Button kind="primary" type="submit" disabled={busy}>{busy?t('loading',locale):t('submit',locale)}</Button>
      </form>
      <button className="auth-switch" onClick={()=>{setSignup((v)=>!v);setPassword('');}}>{t(signup?'switchToSignIn':'switchToSignUp',locale)}</button>
      <div className="auth-security"><Shield size={15}/><span>{t('serverPrivacy',locale)}</span></div>
    </div><div className="auth-foot">{t('footer',locale)} · {t('noCrossServer',locale)}</div></main>
  </div>;
}
