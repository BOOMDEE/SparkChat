import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';
import { ArrowLeft, Check, FileText, Globe2, ImagePlus, LogOut, Menu, MessageSquare, Moon, Paperclip, PhoneCall, Plus, Search, Send, Settings2, Shield, Sun, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { api, ApiFailure } from './api.js';
import { formatDate, getLocale, setLocale, t, type Locale, type TranslationKey } from './i18n.js';
import { AuthScreen } from './components/AuthScreen.js';
import { PersonRow, SelectRow } from './components/People.js';
import { Avatar, Button, EmptyBlock, EmptyInline, NavButton, PageHeader } from './components/ui.js';
import type { AuthForm, BlockedUser, ChatMessage, Conversation, FriendRequest, GroupInvite, GroupMember, Privacy, Profile, Scope, SelfUser, Tab, UserSummary, Visibility } from './types.js';

const errorKeys: Record<string, TranslationKey> = {
  INVALID_CREDENTIALS:'invalidCredentials', USERNAME_TAKEN:'usernameTaken', REQUEST_NOT_ALLOWED:'requestNotAllowed',
  MESSAGE_NOT_ALLOWED:'messageNotAllowed', INVITE_NOT_ALLOWED:'inviteNotAllowed', BLOCKED:'blockedError',
  RATE_LIMITED:'rateLimited', FILE_TOO_LARGE:'fileTooLarge', INVALID_AVATAR_FILE:'invalidAvatar',
  INVALID_FILE_REFERENCE:'invalidFile', NETWORK_ERROR:'networkError', AUTH_REQUIRED:'signInAgain',
  FILE_IN_USE:'fileInUse', GROUP_LIMIT:'groupLimit', NOT_FOUND:'userNotFound', INVALID_INPUT:'genericError', FORBIDDEN:'ownerOnly', OWNER_CANNOT_LEAVE:'ownerCannotLeave',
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
    name = name.replaceAll('[', '').replaceAll(']', '').replaceAll('`', '').slice(0,70) || 'file';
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
  const [isDark, setIsDark] = useState(() => {
    try { return window.localStorage.getItem('sparkchat-theme') === 'dark'; } catch { return false; }
  });
  const [mobileNavigation, setMobileNavigation] = useState(false);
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
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [syncIssue, setSyncIssue] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [searchText, setSearchText] = useState('');
  const [results, setResults] = useState<UserSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sendingMessageIds, setSendingMessageIds] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const messageText = selectedId ? drafts[selectedId] || '' : '';
  const [groupTitle, setGroupTitle] = useState('');
  const [showGroupForm, setShowGroupForm] = useState(false);
  const [showInviteForm, setShowInviteForm] = useState(false);
  const [showGroupMembers, setShowGroupMembers] = useState(false);
  const [groupMembers, setGroupMembers] = useState<GroupMember[]>([]);
  const [groupMembersLoading, setGroupMembersLoading] = useState(false);
  const [inviteNames, setInviteNames] = useState('');
  const [profileForm, setProfileForm] = useState({ nickname: '', sparkCallUsername: '' });
  const [privacy, setPrivacy] = useState<Privacy | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const profileDrawerRef = useRef<HTMLElement>(null);
  const profileCloseRef = useRef<HTMLButtonElement>(null);
  const profileReturnFocusRef = useRef<HTMLElement | null>(null);
  const submissionLockRef = useRef(false);
  const sendingMessageIdsRef = useRef(new Set<string>());
  const sessionEpochRef = useRef(0);
  const selectedConversation = useMemo(() => conversations.find((c) => c.id === selectedId) || null, [conversations, selectedId]);
  const profileOpen = Boolean(profile && tab !== 'settings');

  function setDraft(text: string, conversationId = selectedId) {
    if (!conversationId) return;
    setDrafts((current) => ({ ...current, [conversationId]: text }));
  }

  const announce = (message: string) => { setNotice(message); setError(''); window.setTimeout(() => setNotice(''), 3500); };
  const report = (cause: unknown) => { setError(errorText(cause, locale)); setNotice(''); };
  async function withSubmission(action: () => Promise<void>) {
    if (submissionLockRef.current) return;
    submissionLockRef.current = true; setSubmitting(true);
    try { await action(); }
    finally { submissionLockRef.current = false; setSubmitting(false); }
  }

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try { window.localStorage.setItem('sparkchat-theme', isDark ? 'dark' : 'light'); } catch { /* Theme preference remains available for this session. */ }
  }, [isDark]);

  useEffect(() => {
    if (!mobileNavigation) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusableSelector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusable = () => Array.from(sidebarRef.current?.querySelectorAll<HTMLElement>(focusableSelector) ?? []).filter((element) => !element.hasAttribute('disabled'));
    const firstFocus = window.setTimeout(() => (focusable()[0] ?? sidebarRef.current)?.focus(), 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setMobileNavigation(false); return; }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) { event.preventDefault(); return; }
      const currentIndex = items.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey && (currentIndex <= 0 || document.activeElement === sidebarRef.current)) { event.preventDefault(); items[items.length - 1]?.focus(); }
      else if (!event.shiftKey && (currentIndex === items.length - 1 || document.activeElement === sidebarRef.current)) { event.preventDefault(); items[0]?.focus(); }
    };
    const closeOnDesktop = () => { if (window.matchMedia('(min-width: 1025px)').matches) setMobileNavigation(false); };
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', closeOnDesktop);
    return () => {
      window.clearTimeout(firstFocus);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', closeOnDesktop);
      document.body.style.overflow = previousOverflow;
      window.setTimeout(() => {
        if (window.matchMedia('(min-width: 1025px)').matches) sidebarRef.current?.querySelector<HTMLElement>(focusableSelector)?.focus();
        else menuButtonRef.current?.focus();
      }, 0);
    };
  }, [mobileNavigation]);

  useEffect(() => {
    if (!profileOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusableSelector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusable = () => Array.from(profileDrawerRef.current?.querySelectorAll<HTMLElement>(focusableSelector) ?? []).filter((element) => !element.hasAttribute('disabled'));
    const focusFirst = window.setTimeout(() => (profileCloseRef.current ?? focusable()[0])?.focus(), 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setProfile(null); return; }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) { event.preventDefault(); profileDrawerRef.current?.focus(); return; }
      const currentIndex = items.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey && (currentIndex <= 0 || !profileDrawerRef.current?.contains(document.activeElement))) { event.preventDefault(); items[items.length - 1]?.focus(); }
      else if (!event.shiftKey && (currentIndex === items.length - 1 || !profileDrawerRef.current?.contains(document.activeElement))) { event.preventDefault(); items[0]?.focus(); }
    };
    const onFocusIn = (event: FocusEvent) => {
      if (profileDrawerRef.current && !profileDrawerRef.current.contains(event.target as Node)) (profileCloseRef.current ?? focusable()[0])?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      window.clearTimeout(focusFirst);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('focusin', onFocusIn);
      document.body.style.overflow = previousOverflow;
      window.setTimeout(() => {
        const opener = profileReturnFocusRef.current;
        if (opener?.isConnected) opener.focus();
        else document.querySelector<HTMLElement>('.main-area')?.focus();
      }, 0);
    };
  }, [profileOpen]);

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
    if (!user?.username) { setMessagesLoading(false); return undefined; }
    if (!selectedId) { setMessages([]); setMessagesLoading(false); }
    const controller = new AbortController();
    let active = true;
    let processing = false;
    let firstLoad = true;
    const refresh = async () => {
      if (processing) return;
      processing = true;
      if (selectedId && firstLoad) setMessagesLoading(true);
      try {
        const [c, f, r, g] = await Promise.all([
          api<{conversations: Conversation[]}>('/api/conversations', { signal:controller.signal }),
          api<{friends: UserSummary[]}>('/api/friends', { signal:controller.signal }),
          api<{requests: FriendRequest[]}>('/api/friend-requests', { signal:controller.signal }),
          api<{invites: GroupInvite[]}>('/api/group-invites', { signal:controller.signal }),
        ]);
        const selectedMessages = selectedId
          ? await api<{messages: ChatMessage[]}>(`/api/conversations/${selectedId}/messages`, { signal:controller.signal })
          : null;
        if (!active) return;
        setConversations(c.conversations); setFriends(f.friends); setFriendRequests(r.requests); setGroupInvites(g.invites);
        if (selectedId) setMessages(selectedMessages?.messages || []);
        else setMessages([]);
        setSyncIssue(false);
      } catch (cause) {
        if (!active || controller.signal.aborted) return;
        if (cause instanceof ApiFailure && cause.status === 401) {
          setUser(null); setError(t('signInAgain', locale));
        } else if (cause instanceof ApiFailure && cause.status === 404 && selectedId) {
          setMessages([]); setSelectedId(null); setSyncIssue(false);
        } else setSyncIssue(true);
      } finally {
        processing = false;
        if (active) { setMessagesLoading(false); firstLoad = false; }
      }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 3500);
    return () => { active = false; controller.abort(); window.clearInterval(timer); };
  }, [user?.username, selectedId, locale]);
  useEffect(() => {
    if (tab !== 'find' || searchText.trim().length < 3) { setResults([]); return; }
    const timer = window.setTimeout(() => api<{users: UserSummary[]}>(`/api/users?q=${encodeURIComponent(searchText.trim())}`).then((r) => setResults(r.users)).catch(() => setResults([])), 250);
    return () => window.clearTimeout(timer);
  }, [searchText, tab]);
  useEffect(() => { if (conversations.length && !selectedId && tab === 'home') setSelectedId(conversations[0].id); }, [conversations, selectedId, tab]);
  useEffect(() => { setShowGroupMembers(false); setGroupMembers([]); }, [selectedId]);

  function changeLocale() {
    const next = locale === 'zh-CN' ? 'en-US' : 'zh-CN'; setLocale(next); setCurrentLocale(next);
  }
  async function login(form: AuthForm, signup: boolean) {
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
    sessionEpochRef.current += 1;
    try { await api('/api/auth/session',{method:'DELETE'}); } catch { /* Clear local state even when the session endpoint is unavailable. */ }
    setUser(null); setConversations([]); setFriends([]); setMessages([]); setDrafts({}); setGroupMembers([]); setSelectedId(null); setProfile(null); setTab('home');
  }
  async function openProfile(person: UserSummary) {
    profileReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
    await withSubmission(async () => {
      try { await api('/api/friend-requests',{method:'POST',body:{username:person.username}}); await refreshData(); announce(t('requestSent',locale)); }
      catch (cause) { report(cause); }
    });
  }
  async function blockPerson(person: UserSummary) {
    if (!person.username) return;
    await withSubmission(async () => {
      try { await api('/api/blocks',{method:'POST',body:{username:person.username}}); await refreshData(); setProfile(null); announce(t('blockedSuccess',locale)); }
      catch (cause) { report(cause); }
    });
  }
  async function unblockPerson(username: string) {
    await withSubmission(async () => {
      try { await api(`/api/blocks/${encodeURIComponent(username)}`,{method:'DELETE'}); await refreshData(); announce(t('unblockedSuccess',locale)); }
      catch (cause) { report(cause); }
    });
  }
  async function removeFriend(username: string) {
    await withSubmission(async () => {
      try { await api(`/api/friends/${encodeURIComponent(username)}`,{method:'DELETE'}); await refreshData(); setProfile(null); announce(t('friendRemoved',locale)); }
      catch (cause) { report(cause); }
    });
  }
  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    const conversationId = selectedId;
    if (!conversationId || !messageText.trim()) return;
    if (sendingMessageIdsRef.current.has(conversationId)) return;
    const sessionEpoch = sessionEpochRef.current;
    sendingMessageIdsRef.current.add(conversationId);
    setSendingMessageIds([...sendingMessageIdsRef.current]);
    const body = messageText; setDraft('', conversationId);
    try {
      await api(`/api/conversations/${conversationId}/messages`,{method:'POST',body:{body}});
      const result = await api<{messages:ChatMessage[]}>(`/api/conversations/${conversationId}/messages`);
      if (selectedId === conversationId) setMessages(result.messages);
      await refreshData();
    } catch (cause) { if (sessionEpochRef.current === sessionEpoch) { setDraft(body, conversationId); report(cause); } }
    finally { sendingMessageIdsRef.current.delete(conversationId); setSendingMessageIds([...sendingMessageIdsRef.current]); }
  }
  async function uploadAttachment(file?: File) {
    const conversationId = selectedId;
    if (!file || !conversationId) return;
    const sessionEpoch = sessionEpochRef.current;
    const mediaId = crypto.randomUUID().replaceAll('-','').toLowerCase();
    const form = new FormData(); form.append('purpose','attachment'); form.append('file',file); form.append('mediaId',mediaId);
    try {
      const result = await api<{url:string}>('/api/media',{method:'POST',form});
      if (sessionEpochRef.current !== sessionEpoch) {
        try { await api(`/api/media/${mediaId}`,{method:'DELETE'}); } catch { rememberPendingMediaId(mediaId); }
        return;
      }
      setDrafts((current) => {
        const draft = current[conversationId] || '';
        return { ...current, [conversationId]:`${draft}${draft.trim() ? '\n' : ''}file<${result.url}>\n` };
      });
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
    await withSubmission(async () => {
      try { await api('/api/me',{method:'PATCH',body:{avatarMediaId:null}}); await refreshData(); announce(t('avatarRemoved',locale)); }
      catch (cause) { report(cause); }
    });
  }
  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    await withSubmission(async () => {
      try { const result=await api<{user:SelfUser}>('/api/me',{method:'PATCH',body:{nickname:profileForm.nickname,sparkCallUsername:profileForm.sparkCallUsername}}); setUser(result.user); await refreshData(); announce(t('saved',locale)); }
      catch (cause) { report(cause); }
    });
  }
  async function savePrivacy(event: FormEvent) {
    event.preventDefault(); if (!privacy) return;
    await withSubmission(async () => {
      try { const result=await api<{privacy:Privacy}>('/api/me/privacy',{method:'PATCH',body:privacy}); setPrivacy(result.privacy); await refreshData(); announce(t('saved',locale)); }
      catch (cause) { report(cause); }
    });
  }
  async function createGroup(event: FormEvent) {
    event.preventDefault();
    if (!groupTitle.trim()) { setError(t('enterGroupName',locale)); return; }
    await withSubmission(async () => {
      try { const result=await api<{conversationId:string}>('/api/groups',{method:'POST',body:{title:groupTitle.trim()}}); setGroupTitle(''); setShowGroupForm(false); await refreshData(); setSelectedId(result.conversationId); setTab('home'); announce(t('createdGroup',locale)); }
      catch (cause) { report(cause); }
    });
  }
  async function sendInvites(event: FormEvent) {
    event.preventDefault();
    if (!selectedId) return;
    const usernames=[...new Set(inviteNames.split(/[\s,，;；]+/).map((s)=>s.trim()).filter(Boolean))];
    if (!usernames.length) { setError(t('inviteNameRequired',locale)); return; }
    await withSubmission(async () => {
      try { await api(`/api/groups/${selectedId}/invites`,{method:'POST',body:{usernames}}); setInviteNames(''); setShowInviteForm(false); announce(t('inviteSent',locale)); await refreshData(); }
      catch (cause) { report(cause); }
    });
  }
  async function toggleGroupMembers() {
    const conversationId = selectedId;
    if (!conversationId) return;
    const next = !showGroupMembers;
    setShowGroupMembers(next);
    if (!next) return;
    setGroupMembersLoading(true);
    try {
      const result = await api<{members: GroupMember[]}>(`/api/groups/${conversationId}/members`);
      if (selectedId === conversationId) setGroupMembers(result.members);
    } catch (cause) { report(cause); }
    finally { setGroupMembersLoading(false); }
  }
  async function removeGroupMember(username: string) {
    const conversationId = selectedId;
    if (!conversationId || !window.confirm(t('removeMemberConfirm', locale))) return;
    await withSubmission(async () => {
      try {
        await api(`/api/groups/${conversationId}/members/${encodeURIComponent(username)}`, { method:'DELETE' });
        const result = await api<{members: GroupMember[]}>(`/api/groups/${conversationId}/members`);
        if (selectedId === conversationId) setGroupMembers(result.members);
        await refreshData();
        announce(t('memberRemoved', locale));
      } catch (cause) { report(cause); }
    });
  }
  async function leaveGroup() {
    const conversationId = selectedId;
    if (!conversationId || !window.confirm(t('leaveGroupConfirm', locale))) return;
    await withSubmission(async () => {
      try {
        await api(`/api/groups/${conversationId}/leave`, { method:'POST' });
        setShowGroupMembers(false); setGroupMembers([]); setSelectedId(null);
        await refreshData();
        announce(t('leftGroup', locale));
      } catch (cause) { report(cause); }
    });
  }
  async function respondFriend(request: FriendRequest, action: 'accept'|'decline') {
    await withSubmission(async () => {
      try { await api(`/api/friend-requests/${request.id}/${action}`,{method:'POST'}); await refreshData(); announce(t(action==='accept'?'friendAccepted':'requestDeclined',locale)); }
      catch (cause) { report(cause); }
    });
  }
  async function respondInvite(invite: GroupInvite, action: 'accept'|'decline') {
    await withSubmission(async () => {
      try {
        const result=await api<{conversationId:string|null}>(`/api/group-invites/${invite.id}/${action}`,{method:'POST'});
        await refreshData();
        if (action==='accept' && result.conversationId) { setSelectedId(result.conversationId); setTab('home'); announce(t('inviteAccepted',locale)); }
        else announce(t('inviteDeclined',locale));
      } catch (cause) { report(cause); }
    });
  }
  async function blockCurrentConversation() {
    if (!selectedConversation?.id) return;
    try { await api(`/api/conversations/${selectedConversation.id}/block`,{method:'POST'}); setSelectedId(null); await refreshData(); announce(t('blockedSuccess',locale)); }
    catch (cause) { report(cause); }
  }

  if (authLoading) return <div className="loading-screen">{t('loading',locale)}</div>;
  if (!user) return <AuthScreen locale={locale} onLocale={changeLocale} onSubmit={login} busy={busy} error={error} />;

  return <div className="app-frame">
    <header className="app-topbar">
      <div className="app-topbar-brand">
        <button ref={menuButtonRef} className="mobile-menu-button icon-button focus-ring" aria-label={mobileNavigation ? t('closeNavigation', locale) : t('openNavigation', locale)} aria-expanded={mobileNavigation} aria-controls="main-navigation" onClick={() => setMobileNavigation((open) => !open)}>
          {mobileNavigation ? <X size={19} aria-hidden="true" /> : <Menu size={19} aria-hidden="true" />}
        </button>
        <div className="brand-lockup"><span className="brand-mark" aria-hidden="true"><MessageSquare size={13} fill="currentColor" strokeWidth={1.8} /></span><span>{t('brand',locale)}</span></div>
      </div>
      <div className="app-topbar-actions">
        <span className="topbar-server-label"><span className="server-dot" aria-hidden="true" />{t('onlyServer', locale)}</span>
        <button className="icon-button focus-ring topbar-locale" onClick={changeLocale} title={t('language',locale)} aria-label={t('language',locale)}><Globe2 size={16} aria-hidden="true"/><span>{locale==='zh-CN'?'中':'EN'}</span></button>
        <Button kind="quiet" className="topbar-icon" onClick={() => setIsDark((value) => !value)} aria-label={isDark ? t('switchToLight', locale) : t('switchToDark', locale)} title={isDark ? t('switchToLight', locale) : t('switchToDark', locale)}>{isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}</Button>
        <div className="topbar-user" title={user.nickname}><Avatar url={user.avatarUrl} name={user.nickname} size="small"/><span>{user.nickname}</span></div>
        <Button kind="quiet" className="topbar-icon" onClick={logout} aria-label={t('signOut',locale)} title={t('signOut',locale)}><LogOut size={16} aria-hidden="true"/></Button>
      </div>
    </header>
    <div className="app-shell">
    {mobileNavigation && <button className="nav-backdrop" aria-label={t('closeNavigation', locale)} onClick={() => setMobileNavigation(false)} />}
    <aside id="main-navigation" ref={sidebarRef} tabIndex={-1} className={`sidebar ${mobileNavigation ? 'is-open' : ''}`} aria-label={t('navigationLabel', locale)}>
      <div className="sidebar-user"><Avatar url={user.avatarUrl} name={user.nickname} size="small" /><div className="sidebar-user-copy"><strong>{user.nickname}</strong><span>@{user.username}</span></div></div>
      <nav className="main-nav" aria-label={t('navigationLabel',locale)}>
        <NavButton icon={<MessageSquare size={17}/>} label={t('home',locale)} active={tab==='home'} onClick={()=>setTab('home')} onNavigate={()=>setMobileNavigation(false)} count={0}/>
        <NavButton icon={<Search size={17}/>} label={t('findPeople',locale)} active={tab==='find'} onClick={()=>setTab('find')} onNavigate={()=>setMobileNavigation(false)} />
        <NavButton icon={<Users size={17}/>} label={t('friends',locale)} active={tab==='friends'} onClick={()=>setTab('friends')} onNavigate={()=>setMobileNavigation(false)} count={friends.length}/>
        <NavButton icon={<UserPlus size={17}/>} label={t('requests',locale)} active={tab==='requests'} onClick={()=>setTab('requests')} onNavigate={()=>setMobileNavigation(false)} count={friendRequests.filter((r)=>r.direction==='incoming').length+groupInvites.length}/>
      </nav>
      <div className="sidebar-section-head"><span>{t('home',locale)}</span><button className="icon-button" onClick={()=>setShowGroupForm((v)=>!v)} aria-label={t('newGroup',locale)} title={t('newGroup',locale)}><Plus size={16}/></button></div>
      {showGroupForm && <form className="mini-create-form" onSubmit={createGroup}><input autoFocus value={groupTitle} onChange={(e)=>setGroupTitle(e.target.value)} placeholder={t('groupNamePlaceholder',locale)} maxLength={80}/><div><Button kind="primary" type="submit" disabled={submitting}>{t('create',locale)}</Button><Button onClick={()=>setShowGroupForm(false)}>{t('cancel',locale)}</Button></div></form>}
      <div className="conversation-list">
        {conversations.map((conversation)=><button key={conversation.id} className={`conversation-item focus-ring ${selectedId===conversation.id?'selected':''}`} aria-current={selectedId===conversation.id?'page':undefined} onClick={()=>{setSelectedId(conversation.id);setTab('home');setProfile(null);setMobileNavigation(false);}}>
          <Avatar url={conversation.kind==='direct'?conversation.other?.avatarUrl:null} name={conversation.kind==='group'?(conversation.title||'G'):personTitle(conversation.other,locale)} size="small" />
          <span className="conversation-copy"><strong>{conversation.kind==='group'?conversation.title:personTitle(conversation.other,locale)}</strong><small>{conversation.lastMessage?messagePreview(conversation.lastMessage,locale):(conversation.kind==='group'?t('group',locale):t('direct',locale))}</small></span>
          {conversation.kind==='group'&&<span className="kind-dot">G</span>}
        </button>)}
        {!conversations.length&&<p className="sidebar-empty">{t('noConversation',locale)}</p>}
      </div>
      <div className="sidebar-bottom">
        <NavButton icon={<Settings2 size={17}/>} label={t('settings',locale)} active={tab==='settings'} onClick={()=>{setTab('settings');setProfile(null);}} onNavigate={()=>setMobileNavigation(false)} />
      </div>
    </aside>

    <main className="main-area" tabIndex={-1}>
      {syncIssue&&<div className="sync-warning" role="status" aria-live="polite">{t('connectionRetrying',locale)}</div>}
      {(error||notice)&&<div className={`toast ${error?'toast-error':'toast-notice'}`} role={error?'alert':'status'} aria-live={error?'assertive':'polite'} aria-atomic="true"><span>{error||notice}</span><button className="focus-ring" onClick={()=>{setError('');setNotice('');}} aria-label={t('closeNotice',locale)}><X size={15}/></button></div>}
      {tab==='home'&&<section className="chat-layout">
        {selectedConversation ? <>
          <header className="chat-header">
            <div className="header-person">
              <button className="mobile-back icon-button" onClick={()=>setSelectedId(null)} aria-label={t('back',locale)}><ArrowLeft size={18}/></button>
              <Avatar url={selectedConversation.kind==='direct'?selectedConversation.other?.avatarUrl:null} name={selectedConversation.kind==='group'?(selectedConversation.title||'G'):personTitle(selectedConversation.other,locale)} size="normal" />
              <div><h1>{selectedConversation.kind==='group'?selectedConversation.title:personTitle(selectedConversation.other,locale)}</h1><p>{selectedConversation.kind==='group'?t('groupInfo',locale):selectedConversation.other?.presence=== 'online'?t('online',locale):selectedConversation.other?.presence==='recent'?t('recentlyActive',locale):t('direct',locale)}</p></div>
            </div>
            <div className="header-actions">
              {selectedConversation.kind==='group'&&<>
                <Button aria-label={t('groupMembersTitle',locale)} aria-expanded={showGroupMembers} aria-controls="group-members-panel" onClick={()=>void toggleGroupMembers()}><Users size={15}/><span className="header-action-label">{t('groupMembersTitle',locale)}</span></Button>
                <Button aria-label={t('invitePeople',locale)} onClick={()=>setShowInviteForm((v)=>!v)}><UserPlus size={15}/><span className="header-action-label">{t('invitePeople',locale)}</span></Button>
              </>}
              {selectedConversation.kind==='direct'&&<Button kind="quiet" onClick={blockCurrentConversation} title={t('block',locale)}><Shield size={16}/><span className="desktop-only">{t('block',locale)}</span></Button>}
            </div>
          </header>
          {showInviteForm&&selectedConversation.kind==='group'&&<form className="invite-strip" onSubmit={sendInvites}><input value={inviteNames} onChange={(e)=>setInviteNames(e.target.value)} placeholder={t('inviteHint',locale)}/><Button kind="primary" type="submit" disabled={submitting}>{t('invite',locale)}</Button><Button onClick={()=>setShowInviteForm(false)}>{t('cancel',locale)}</Button></form>}
          {showGroupMembers&&selectedConversation.kind==='group'&&<section id="group-members-panel" className="group-members-panel" aria-labelledby="group-members-title">
            <div className="group-members-heading"><div><h2 id="group-members-title">{t('groupMembersTitle',locale)}</h2><span>{t('groupMemberCount',locale).replace('{count}',String(groupMembers.length))}</span></div><button className="icon-button focus-ring" onClick={()=>setShowGroupMembers(false)} aria-label={t('closeGroupMembers',locale)}><X size={16}/></button></div>
            {groupMembersLoading?<p className="muted-helper">{t('loading',locale)}</p>:groupMembers.length?<ul className="group-member-list">{groupMembers.map((member,i)=><li key={`${member.username||member.role}-${i}`}>
              <Avatar url={member.avatarUrl} name={member.nickname||member.username||t('unknownUser',locale)} size="small"/><span className="group-member-copy"><strong>{member.nickname||member.username||t('unknownUser',locale)}</strong><small>{member.username?`@${member.username}`:t('idHidden',locale)}</small></span>
              {member.role==='owner'&&<span className="status-pill">{t('groupOwner',locale)}</span>}
              {groupMembers.find((item)=>item.isSelf)?.role==='owner'&&!member.isSelf&&member.username&&<Button kind="quiet" disabled={submitting} onClick={()=>void removeGroupMember(member.username!)} aria-label={`${t('removeMember',locale)} @${member.username}`}><UserMinus size={15}/>{t('removeMember',locale)}</Button>}
            </li>)}</ul>:<p className="muted-helper">{t('noMembers',locale)}</p>}
            {!groupMembersLoading&&groupMembers.find((member)=>member.isSelf)?.role==='member'&&<div className="group-members-footer"><Button kind="danger" disabled={submitting} onClick={()=>void leaveGroup()}><LogOut size={15}/>{t('leaveGroup',locale)}</Button></div>}
          </section>}
          <div className="messages-area" aria-live="polite">
            {messagesLoading&&messages.length===0?<div className="empty-state"><div className="empty-icon"><MessageSquare size={24}/></div><h2>{t('messagesLoading',locale)}</h2></div>:messages.length===0?<div className="empty-state"><div className="empty-icon"><MessageSquare size={24}/></div><h2>{t('noMessages',locale)}</h2><p>{selectedConversation.kind==='group'?t('groupInfo',locale):t('chatInfo',locale)}</p></div>:messages.map((item)=><article key={item.id} className={`message-row ${item.isMine?'mine':''}`}>
              {!item.isMine&&<Avatar url={item.sender.avatarUrl} name={displayName(item.sender,locale)} size="small"/>}
              <div className="message-content"><div className="message-meta">{!item.isMine&&<strong>{displayName(item.sender,locale)}</strong>}<time dateTime={item.createdAt}>{formatDate(item.createdAt,locale)}</time></div><div className="message-bubble"><MarkdownBody body={item.body} locale={locale}/></div></div>
            </article>)}
          </div>
          <form className="composer" onSubmit={sendMessage}>
            <textarea aria-label={t('messageLabel',locale)} value={messageText} onChange={(e)=>setDraft(e.target.value)} placeholder={t('messagePlaceholder',locale)} maxLength={10000} rows={3} onKeyDown={(e)=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();void sendMessage(e as unknown as FormEvent);}}}/>
            <div className="composer-toolbar"><span className="composer-hint">{t('safeMarkdown',locale)}</span><div><input ref={fileInput} type="file" className="visually-hidden" aria-label={t('chooseFile',locale)} onChange={(e)=>void uploadAttachment(e.target.files?.[0])}/><Button onClick={()=>fileInput.current?.click()} title={t('attach',locale)} aria-label={t('attach',locale)}><Paperclip size={16}/></Button><Button kind="primary" type="submit" disabled={!messageText.trim()||sendingMessageIds.includes(selectedId||'')}><Send size={15}/>{t('send',locale)}</Button></div></div>
          </form>
        </>:<div className="empty-state home-empty"><div className="empty-icon"><MessageSquare size={24}/></div><h2>{t('brand',locale)}</h2><p>{t('noConversation',locale)}</p><Button kind="primary" onClick={()=>setTab('find')}><Search size={16}/>{t('findPeople',locale)}</Button></div>}
      </section>}

      {tab==='find'&&<section className="page-view">
        <PageHeader eyebrow={t('onlyServer',locale)} title={t('searchTitle',locale)} subtitle={t('idSearchNote',locale)} />
        <div className="search-box"><Search size={18} aria-hidden="true"/><input autoFocus aria-label={t('searchUsers',locale)} value={searchText} onChange={(e)=>setSearchText(e.target.value)} placeholder={t('searchHint',locale)}/></div>
        {searchText.trim().length<3?<p className="muted-helper">{t('searchMin',locale)}</p>:<div className="people-list">{results.map((person,i)=><PersonRow key={`${person.username}-${i}`} person={person} locale={locale} onOpen={()=>void openProfile(person)} onMessage={()=>void openDirect(person)} onRequest={()=>void sendFriendRequest(person)}/>) }{!results.length&&<EmptyInline>{t('noResults',locale)}</EmptyInline>}</div>}
      </section>}

      {tab==='friends'&&<section className="page-view"><PageHeader eyebrow={t('onlyServer',locale)} title={t('friends',locale)} subtitle={t('directInfo',locale)}/>
        {friends.length?<div className="people-list">{friends.map((person,i)=><PersonRow key={`${person.username}-${i}`} person={person} locale={locale} onOpen={()=>void openProfile(person)} onMessage={()=>void openDirect(person)} onRequest={()=>void sendFriendRequest(person)} friend onRemove={()=>person.username&&void removeFriend(person.username)}/>)}</div>:<EmptyBlock title={t('noFriends',locale)} action={<Button kind="primary" onClick={()=>setTab('find')}><Search size={15}/>{t('findPeople',locale)}</Button>}/>}
      </section>}

      {tab==='requests'&&<section className="page-view"><PageHeader eyebrow={t('onlyServer',locale)} title={t('requests',locale)} subtitle={t('groupInviteMustAccept',locale)}/>
        <div className="request-columns"><div className="panel-card"><div className="panel-title"><UserPlus size={17}/><h2>{t('incomingRequests',locale)}</h2></div>
          {friendRequests.filter((r)=>r.direction==='incoming').length?friendRequests.filter((r)=>r.direction==='incoming').map((request)=>{const label=request.nickname||request.username||t('unknownUser',locale);return <div className="request-row" key={request.id}><Avatar url={null} name={label} size="small"/><div className="request-copy"><strong>{label}</strong><small>{request.username?`@${request.username}`:t('profileHidden',locale)}</small></div><Button kind="primary" disabled={submitting} onClick={()=>void respondFriend(request,'accept')}><Check size={15}/>{t('acceptFriendRequest',locale)}</Button><Button kind="quiet" disabled={submitting} onClick={()=>void respondFriend(request,'decline')}><X size={15}/>{t('declineFriendRequest',locale)}</Button></div>}):<EmptyInline>{t('noPendingRequests',locale)}</EmptyInline>}
          {friendRequests.filter((r)=>r.direction==='outgoing').map((request)=>{const label=request.nickname||request.username||t('unknownUser',locale);return <div className="request-row request-outgoing" key={request.id}><Avatar url={null} name={label} size="small"/><div className="request-copy"><strong>{label}</strong><small>{request.username?`@${request.username}`:t('profileHidden',locale)}</small></div><span className="status-pill">{t('pending',locale)}</span></div>})}
        </div><div className="panel-card"><div className="panel-title"><Users size={17}/><h2>{t('groupInvitations',locale)}</h2></div>
          {groupInvites.length?groupInvites.map((invite)=><div className="request-row invite-row" key={invite.id}><span className="group-mini-icon"><Users size={16}/></span><div className="request-copy"><strong>{invite.title}</strong><small>{t('invitedBy',locale)} {invite.inviter.nickname||invite.inviter.username||t('unknownUser',locale)}</small></div><Button kind="primary" disabled={submitting} onClick={()=>void respondInvite(invite,'accept')}><Check size={15}/>{t('acceptGroupInvite',locale)}</Button><Button kind="quiet" disabled={submitting} onClick={()=>void respondInvite(invite,'decline')}><X size={15}/>{t('declineGroupInvite',locale)}</Button></div>):<EmptyInline>{t('noRequests',locale)}</EmptyInline>}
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
            <Button kind="primary" type="submit" disabled={submitting||busy}><Check size={15}/>{t('saveProfile',locale)}</Button>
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
              <Button kind="primary" type="submit" disabled={submitting||busy}><Check size={15}/>{t('savePrivacy',locale)}</Button>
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

    {profileOpen&&<button className="profile-backdrop" aria-label={t('closeProfile',locale)} onClick={()=>setProfile(null)} />}
    {profileOpen&&profile&&<aside ref={profileDrawerRef} className="profile-drawer" role="dialog" aria-modal="true" aria-labelledby="profile-drawer-title" tabIndex={-1}><div className="drawer-header"><span id="profile-drawer-title">{t('profile',locale)}</span><button ref={profileCloseRef} className="icon-button focus-ring" onClick={()=>setProfile(null)} aria-label={t('closeProfile',locale)}><X size={17}/></button></div>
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
    </div>
    <footer className="site-footer"><span>{t('footer',locale)}</span><span>{t('designBy',locale)}</span></footer>
  </div>;
}
