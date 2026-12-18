import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';
import { ArrowLeft, Check, FileText, Globe2, ImagePlus, LogOut, Menu, MessageSquare, Moon, Paperclip, Pencil, PhoneCall, Plus, Reply, Search, Send, Settings2, Shield, Sun, Trash2, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { api, apiUploadWithProgress, ApiFailure } from './api.js';
import { blockOutbox, createIdentity, decryptAttachment, deleteIdentity, encryptAttachment, exportIdentityBackup, fingerprint, importIdentityBackup, loadIdentity, loadOutbox, openMessageForUser, pinMemberKeys, removeOutbox, sameIdentity, saveIdentity, saveOutbox, sealMessage } from './e2ee.js';
import type { LocalIdentity, QueuedMessage } from './e2ee.js';
import { formatDate, getLocale, setLocale, t, type Locale, type TranslationKey } from './i18n.js';
import { AuthScreen } from './components/AuthScreen.js';
import { VoidIdBinding } from './components/VoidIdBinding.js';
import { checkVoidIdAvailability, startVoidIdLogin } from './voidid.js';
import { PersonRow, SelectRow } from './components/People.js';
import { Avatar, Button, EmptyBlock, EmptyInline, NavButton, PageHeader } from './components/ui.js';
import type { AuthForm, BlockedUser, ChatMessage, Conversation, ConversationKeys, FriendRequest, GroupInvite, GroupMember, Privacy, Profile, Scope, SelfUser, Tab, UserSummary, Visibility } from './types.js';

const errorKeys: Record<string, TranslationKey> = {
  INVALID_CREDENTIALS:'invalidCredentials', USERNAME_TAKEN:'usernameTaken', REQUEST_NOT_ALLOWED:'requestNotAllowed',
  MESSAGE_NOT_ALLOWED:'messageNotAllowed', INVITE_NOT_ALLOWED:'inviteNotAllowed', BLOCKED:'blockedError', KEY_EPOCH_CHANGED:'membersChangedRetry', E2EE_SETUP_REQUIRED:'keySetupRequired', IDENTITY_ALREADY_SET:'identityMismatch', INVALID_MESSAGE_SIGNATURE:'messageCouldNotVerify', INVALID_WEBHOOK_URL:'webhookUrlInvalid',
  RATE_LIMITED:'rateLimited', FILE_TOO_LARGE:'fileTooLarge', INVALID_AVATAR_FILE:'invalidAvatar',
  INVALID_FILE_REFERENCE:'invalidFile', NETWORK_ERROR:'networkError', AUTH_REQUIRED:'signInAgain',
  BACKUP_PASSPHRASE_TOO_SHORT:'backupPassphraseTooShort', BACKUP_PASSPHRASE_TOO_LONG:'backupPassphraseTooLong', KEY_BACKUP_UNAVAILABLE:'keyBackupUnavailable', KEY_BACKUP_INVALID:'keyBackupInvalid', KEY_BACKUP_IDENTITY_MISMATCH:'keyBackupIdentityMismatch', backupPassphraseMismatch:'backupPassphraseMismatch', keyBackupFileRequired:'keyBackupFileRequired',
  FILE_IN_USE:'fileInUse', GROUP_LIMIT:'groupLimit', MESSAGE_NOT_FOUND:'messageNotFound', MESSAGE_ID_CONFLICT:'messageIdConflict', NOT_FOUND:'userNotFound', INVALID_INPUT:'genericError', FORBIDDEN:'ownerOnly', OWNER_CANNOT_LEAVE:'ownerCannotLeave',
};
const pendingMediaKey = 'sparkchat.pending-media-cleanups';
const localEncryptedFile = /^\/api\/media\/([a-f0-9]{32})(?:\?name=([^#]*))?#sc-e2ee=v1\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{16})(?:\.([A-Za-z0-9_-]+))?$/i;
const availableReactions=['👍','❤️','😂','😮','😢','🎉'] as const;
function encodeBase64UrlText(value:string):string{const bytes=new TextEncoder().encode(value);let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);return btoa(binary).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');}
function decodeBase64UrlText(value:string):string{const padded=value.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-value.length%4)%4);const binary=atob(padded);const bytes=new Uint8Array(binary.length);for(let index=0;index<binary.length;index++)bytes[index]=binary.charCodeAt(index);return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
function safeFilename(value:string,fallback:string):string{return value.replace(/[\\/\u0000-\u001f<>]/g,'_').slice(0,180)||fallback;}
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
  if(error instanceof Error)return t(errorKeys[error.message]||'genericError',locale);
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
    const local = /^\/api\/media\/[a-f0-9]{32}(?:\?name=[^?&#]*)?$/i.test(url) || localEncryptedFile.test(url);
    if (!local && !['https:','http:'].includes(parsed.protocol)) return full;
    let name = (local ? parsed.searchParams.get('name') || t('attachment',locale) : null) || parsed.pathname.split('/').filter(Boolean).at(-1) || parsed.hostname || 'file';
    try { name = decodeURIComponent(name); } catch { /* Keep the encoded segment as a safe fallback. */ }
    name = name.replaceAll('[', '').replaceAll(']', '').replaceAll('`', '').slice(0,70) || 'file';
    const href = url.replace(/[<>]/g, '');
    const encrypted=localEncryptedFile.exec(url);
    if(encrypted?.[5])try{name=decodeBase64UrlText(encrypted[5]);}catch{/* Ignore invalid encrypted filename metadata. */}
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
function MarkdownBody({ body, locale, onDownload }: { body: string; locale:Locale; onDownload:(href:string)=>void }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]} components={{
    a: ({ href, children }) => {
      const isEncryptedFile=Boolean(href&&localEncryptedFile.test(href));
      const isLocalFile = Boolean(href && (/^\/api\/media\/[a-f0-9]{32}(?:\?name=[^?&#]*)?$/i.test(href)||isEncryptedFile));
      return <a className={isLocalFile ? 'file-chip' : undefined} href={href} target={isLocalFile ? undefined : '_blank'} rel={isLocalFile ? undefined : 'noopener noreferrer'} onClick={isEncryptedFile&&href?(event)=>{event.preventDefault();onDownload(href);}:undefined}>{isLocalFile && <FileText size={14} />}{children}</a>;
    },
  }}>{markdownSource(body,locale)}</ReactMarkdown>;
}
function attachmentIdsInMessage(body:string):string[]{
  const ids=new Set<string>();
  for(const match of body.matchAll(/file<([^<>]*)>/g))try{const url=new URL(match[1],window.location.origin);if(url.origin!==window.location.origin)continue;const id=url.pathname.match(/^\/api\/media\/([a-f0-9]{32})$/i)?.[1];if(id)ids.add(id.toLowerCase());}catch{/* Invalid references remain ordinary Markdown. */}
  return [...ids].sort();
}

export function App() {
  const [locale, setCurrentLocale] = useState<Locale>(getLocale());
  const [isDark, setIsDark] = useState(() => {
    try { return window.localStorage.getItem('sparkchat-theme') === 'dark'; } catch { return false; }
  });
  const [mobileNavigation, setMobileNavigation] = useState(false);
  const [user, setUser] = useState<SelfUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [voidIdBusy, setVoidIdBusy] = useState(false);
  const [voidIdAvailable, setVoidIdAvailable] = useState(false);
  const [voidIdBinding, setVoidIdBinding] = useState(() => new URLSearchParams(window.location.search).get('auth_bind') === '1');
  const [cryptoIdentity,setCryptoIdentity]=useState<LocalIdentity|null>(null);
  const [cryptoReady,setCryptoReady]=useState(false);
  const [cryptoProblem,setCryptoProblem]=useState('');
  const [cryptoFingerprints,setCryptoFingerprints]=useState<Array<{label:string;fingerprint:string}>>([]);
  const [showCryptoDetails,setShowCryptoDetails]=useState(false);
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
  const [replyToMessageId,setReplyToMessageId]=useState<string|null>(null);
  const [editingMessageId,setEditingMessageId]=useState<string|null>(null);
  const [editText,setEditText]=useState('');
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
  const [webhookUri,setWebhookUri]=useState('');
  const [webhookConfigured,setWebhookConfigured]=useState(false);
  const [backupPassphrase,setBackupPassphrase]=useState('');
  const [backupPassphraseConfirm,setBackupPassphraseConfirm]=useState('');
  const [restorePassphrase,setRestorePassphrase]=useState('');
  const [attachmentTransfer,setAttachmentTransfer]=useState<{kind:'upload'|'download';name:string;phase:'encrypting'|'uploading'|'downloading'|'decrypting';progress:number|null}|null>(null);
  const [failedAttachmentTransfer,setFailedAttachmentTransfer]=useState<{kind:'upload';file:File;conversationId:string;name:string;cancelled:boolean}|{kind:'download';href:string;conversationId:string;name:string;cancelled:boolean}|null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  const keyBackupFileInput=useRef<HTMLInputElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const profileDrawerRef = useRef<HTMLElement>(null);
  const profileCloseRef = useRef<HTMLButtonElement>(null);
  const profileReturnFocusRef = useRef<HTMLElement | null>(null);
  const submissionLockRef = useRef(false);
  const sendingMessageIdsRef = useRef(new Set<string>());
  const transferAbortRef=useRef<AbortController|null>(null);
  const conversationKeysRef=useRef(new Map<string,ConversationKeys>());
  const outboxFlushLockRef=useRef(false);
  const sessionEpochRef = useRef(0);
  const selectedConversation = useMemo(() => conversations.find((c) => c.id === selectedId) || null, [conversations, selectedId]);
  const replyTargetMessage=messages.find((message)=>message.id===replyToMessageId);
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

  const configureCrypto=useCallback(async(account:SelfUser)=>{
    setCryptoReady(false);setCryptoProblem('');setCryptoIdentity(null);
    try{
      const identity=await loadIdentity(account.username);
      if(Boolean(account.encryptionPublicKey)!==Boolean(account.signingPublicKey)){setCryptoProblem('identityMismatch');return;}
      if(account.encryptionPublicKey&&account.signingPublicKey){
        if(!identity){setCryptoProblem('localKeyLost');return;}
        if(!sameIdentity(identity,account.encryptionPublicKey,account.signingPublicKey)){setCryptoProblem('identityMismatch');return;}
      }else{
        if(!identity){setCryptoProblem('encryptionIdentitySetup');return;}
        const initialized=await api<{user:SelfUser}>('/api/me/crypto-key',{method:'POST',body:{encryptionPublicKey:identity.encryptionPublicKey,signingPublicKey:identity.signingPublicKey}});
        if(!sameIdentity(identity,initialized.user.encryptionPublicKey!,initialized.user.signingPublicKey!)){setCryptoProblem('identityMismatch');return;}
        setUser(initialized.user);
      }
      setCryptoIdentity(identity);setCryptoReady(true);setCryptoProblem('');
    }catch(cause){
      const code=cause instanceof Error?cause.message:'';
      setCryptoProblem(code==='KEY_STORAGE_UNAVAILABLE'?'keyStorageUnavailable':code==='CRYPTO_UNAVAILABLE'?'cryptoUnavailable':'identityMismatch');
    }
  },[]);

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
      const [c, f, r, g, b, me, webhook] = await Promise.all([
        api<{conversations: Conversation[]}>('/api/conversations'),
        api<{friends: UserSummary[]}>('/api/friends'),
        api<{requests: FriendRequest[]}>('/api/friend-requests'),
        api<{invites: GroupInvite[]}>('/api/group-invites'),
        api<{blocks: BlockedUser[]}>('/api/blocks'),
        api<{user: SelfUser}>('/api/me'),
        api<{configured:boolean}>('/api/me/webhook'),
      ]);
      setConversations(c.conversations); setFriends(f.friends); setFriendRequests(r.requests); setGroupInvites(g.invites); setBlocked(b.blocks);
      setUser(me.user); setProfileForm({ nickname: me.user.nickname, sparkCallUsername: me.user.sparkCallUsername || '' }); setPrivacy(me.user.privacy);
      setWebhookConfigured(webhook.configured);
    } catch (cause) { if (cause instanceof ApiFailure && cause.status === 401) { setUser(null); setError(t('signInAgain', locale)); } }
  }, [user?.username, locale]);

  useEffect(() => {
    const authError = new URLSearchParams(window.location.search).get('auth_error');
    if (authError) {
      const key: Record<string, TranslationKey> = { oidc_unavailable:'oidcUnavailable', oidc_invalid_state:'oidcInvalidState', oidc_cancelled:'oidcInvalidState', oidc_denied:'oidcDenied', oidc_account_not_linked:'oidcAccountNotLinked', oidc_invalid_token:'oidcInvalidToken' };
      setError(t(key[authError] || 'oidcUnavailable', locale));
      const clean = new URL(window.location.href); clean.searchParams.delete('auth_error'); window.history.replaceState({}, '', clean);
    }
    document.documentElement.lang = locale;
    if (!user) {
      api<{user: SelfUser | null}>('/api/auth/me').then((result) => {
        setUser(result.user);
        if (result.user) { setProfileForm({ nickname: result.user.nickname, sparkCallUsername: result.user.sparkCallUsername || '' }); setPrivacy(result.user.privacy); void configureCrypto(result.user); }
      }).catch(() => {}).finally(() => setAuthLoading(false));
    }
  }, [locale,configureCrypto]);

  useEffect(() => {
    if (authLoading || user || voidIdBinding) {
      setVoidIdAvailable(false);
      return undefined;
    }
    let active = true;
    let checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      const available = await checkVoidIdAvailability();
      if (active) setVoidIdAvailable(available);
      checking = false;
    };
    void check();
    const timer = window.setInterval(() => { void check(); }, 30_000);
    const recheckWhenVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', recheckWhenVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', recheckWhenVisible);
    };
  }, [authLoading, user?.username, voidIdBinding]);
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
        let keys:ConversationKeys|null=null;
        if(selectedId&&cryptoReady&&cryptoIdentity){
          try{keys=await api<ConversationKeys>(`/api/conversations/${selectedId}/keys`,{signal:controller.signal});}
          catch(cause){if(cause instanceof ApiFailure&&cause.code==='E2EE_SETUP_REQUIRED')setCryptoProblem('keySetupRequired');else throw cause;}
        }
        let decodedMessages=selectedMessages?.messages||[];
        if(keys&&cryptoIdentity){
          try{await pinMemberKeys(keys.members,user.cryptoUserId);}
          catch(cause){if(cause instanceof Error&&cause.message==='PEER_KEY_CHANGED'){setCryptoProblem('peerKeyChanged');keys=null;}else throw cause;}
        }
        if(selectedId){if(keys)conversationKeysRef.current.set(selectedId,keys);else conversationKeysRef.current.delete(selectedId);}
        if(keys&&cryptoIdentity){
          setCryptoProblem((current)=>current==='keySetupRequired'||current==='peerKeyChanged'?'':current);
          setCryptoFingerprints(await Promise.all(keys.members.map(async(member)=>({label:member.label||t('unknownUser',locale),fingerprint:await fingerprint(member.encryptionPublicKey,member.signingPublicKey)}))));
          decodedMessages=await Promise.all(decodedMessages.map(async(message)=>{
            if(!message.encryptedPayload)return message;
            const sender=keys!.members.find((member)=>member.userId===message.senderUserId);
            if(!sender)return {...message,body:t('messageCouldNotDecrypt',locale),encryptionError:true};
            try{return {...message,body:await openMessageForUser(cryptoIdentity,user.cryptoUserId,selectedId!,message.id,message.senderUserId,sender.signingPublicKey,message.attachmentIds,message.encryptedPayload!,message.replyToMessageId),encryptionError:false};}
            catch{return {...message,body:t('messageCouldNotDecrypt',locale),encryptionError:true};}
          }));
        }else{
          setCryptoFingerprints([]);
          decodedMessages=decodedMessages.map((message)=>message.encryptedPayload?{...message,body:t('messageCouldNotDecrypt',locale),encryptionError:true}:message);
        }
        if(selectedId){
          try{
            const queued=(await loadOutbox(user.username)).filter((item)=>item.conversationId===selectedId&&!decodedMessages.some((message)=>message.id===item.messageId));
            for(const item of queued){
              let body=t('messageCouldNotDecrypt',locale);let encryptionError=true;
              if(cryptoIdentity){try{body=await openMessageForUser(cryptoIdentity,user.cryptoUserId,item.conversationId,item.messageId,user.cryptoUserId,cryptoIdentity.signingPublicKey,item.attachmentIds,item.encryptedPayload,item.replyToMessageId);encryptionError=false;}catch{/* Keep ciphertext queued and surface the local key problem. */}}
              decodedMessages.push({id:item.messageId,body,encryptedPayload:item.encryptedPayload,attachmentIds:item.attachmentIds,createdAt:item.createdAt,isMine:true,senderUserId:user.cryptoUserId,sender:{username:user.username,nickname:user.nickname,avatarUrl:user.avatarUrl},replyToMessageId:item.replyToMessageId,editedAt:null,deletedAt:null,reactions:[],encryptionError,deliveryStatus:item.status==='blocked'?'blocked':'queued'});
            }
            decodedMessages.sort((left,right)=>Date.parse(left.createdAt)-Date.parse(right.createdAt));
          }catch{setCryptoProblem('keyStorageUnavailable');}
        }
        if (!active) return;
        setConversations(c.conversations); setFriends(f.friends); setFriendRequests(r.requests); setGroupInvites(g.invites);
        if (selectedId) setMessages(decodedMessages);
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
  }, [user?.username,user?.cryptoUserId,selectedId,locale,cryptoReady,cryptoIdentity]);
  useEffect(()=>{
    if(!user?.username||!cryptoReady)return;
    let active=true;let processing=false;
    const flush=async()=>{
      if(processing||outboxFlushLockRef.current||!navigator.onLine)return;processing=true;outboxFlushLockRef.current=true;
      try{
        const queued=await loadOutbox(user.username);let changed=false;
        for(const item of queued){
          if(!active)break;if(item.status==='blocked')continue;
          try{
            const current=await api<{messages:ChatMessage[]}>(`/api/conversations/${item.conversationId}/messages`);
            if(current.messages.some((message)=>message.id===item.messageId)){await removeOutbox(user.username,item.messageId);changed=true;continue;}
            await api(`/api/conversations/${item.conversationId}/messages`,{method:'POST',body:{messageId:item.messageId,encryptedPayload:item.encryptedPayload,attachmentIds:item.attachmentIds,replyToMessageId:item.replyToMessageId}});
            await removeOutbox(user.username,item.messageId);changed=true;
          }catch(cause){
            if(!(cause instanceof ApiFailure)||cause.code==='NETWORK_ERROR'||[401,408,425,429].includes(cause.status)||cause.status>=500)break;
            const reason=cause instanceof ApiFailure?cause.code:'UNKNOWN_ERROR';
            await blockOutbox(user.username,item.messageId,reason);
            if(selectedId===item.conversationId)setMessages((messages)=>messages.map((message)=>message.id===item.messageId?{...message,deliveryStatus:'blocked'}:message));
            setNotice(t('messageQueueBlocked',locale));setError('');
          }
        }
        if(changed)await refreshData();
      }catch{setCryptoProblem('keyStorageUnavailable');}
      finally{processing=false;outboxFlushLockRef.current=false;}
    };
    void flush();const onOnline=()=>void flush();window.addEventListener('online',onOnline);const timer=window.setInterval(()=>void flush(),5000);
    return()=>{active=false;window.removeEventListener('online',onOnline);window.clearInterval(timer);};
  },[user?.username,cryptoReady,selectedId,locale,refreshData]);
  useEffect(() => {
    if (tab !== 'find' || searchText.trim().length < 3) { setResults([]); return; }
    const timer = window.setTimeout(() => api<{users: UserSummary[]}>(`/api/users?q=${encodeURIComponent(searchText.trim())}`).then((r) => setResults(r.users)).catch(() => setResults([])), 250);
    return () => window.clearTimeout(timer);
  }, [searchText, tab]);
  useEffect(() => { if (conversations.length && !selectedId && tab === 'home') setSelectedId(conversations[0].id); }, [conversations, selectedId, tab]);
  useEffect(()=>{const id=new URLSearchParams(window.location.search).get('conversation');if(id&&conversations.some((conversation)=>conversation.id===id)){setSelectedId(id);setTab('home');const url=new URL(window.location.href);url.searchParams.delete('conversation');window.history.replaceState({},'',url);}},[conversations]);
  useEffect(() => { setShowGroupMembers(false); setGroupMembers([]);setCryptoFingerprints([]);setReplyToMessageId(null);setEditingMessageId(null);setEditText(''); }, [selectedId]);
  useEffect(()=>{if(tab!=='settings'){setBackupPassphrase('');setBackupPassphraseConfirm('');setRestorePassphrase('');}},[tab]);

  function changeLocale() {
    const next = locale === 'zh-CN' ? 'en-US' : 'zh-CN'; setLocale(next); setCurrentLocale(next);
  }
  async function initializeEncryptionIdentity(){
    if(!user)return;
    await withSubmission(async()=>{
      try{
        const existing=await loadIdentity(user.username);if(existing){setCryptoProblem('identityMismatch');return;}
        await saveIdentity(await createIdentity(user.username));
        await configureCrypto(user);
      }catch(cause){report(cause);}
    });
  }

  async function exportKeyBackup(event:FormEvent){
    event.preventDefault();if(!cryptoIdentity||!cryptoReady)return;
    if(backupPassphrase!==backupPassphraseConfirm){report(new ApiFailure('backupPassphraseMismatch',400));return;}
    await withSubmission(async()=>{
      try{
        const contents=await exportIdentityBackup(cryptoIdentity,backupPassphrase);
        const url=URL.createObjectURL(new Blob([contents],{type:'application/json;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download=`sparkchat-${user?.username||'identity'}-key-backup.json`;document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
        announce(t('keyBackupExported',locale));
      }catch(cause){report(cause);}
      finally{setBackupPassphrase('');setBackupPassphraseConfirm('');}
    });
  }

  async function restoreKeyBackup(event:FormEvent){
    event.preventDefault();if(!user)return;
    await withSubmission(async()=>{
      try{
        const file=keyBackupFileInput.current?.files?.[0];if(!file)throw new ApiFailure('keyBackupFileRequired',400);
        if(file.size>32768)throw new ApiFailure('KEY_BACKUP_INVALID',400);
        const identity=await importIdentityBackup(await file.text(),restorePassphrase);
        if(identity.username!==user.username)throw new ApiFailure('KEY_BACKUP_IDENTITY_MISMATCH',400);
        const existing=await loadIdentity(user.username);
        if(existing&&!sameIdentity(existing,identity.encryptionPublicKey,identity.signingPublicKey))throw new ApiFailure('KEY_BACKUP_IDENTITY_MISMATCH',400);
        let restoredUser=user;
        const hasEncryption=Boolean(user.encryptionPublicKey);const hasSigning=Boolean(user.signingPublicKey);
        if(hasEncryption!==hasSigning)throw new ApiFailure('KEY_BACKUP_IDENTITY_MISMATCH',409);
        if(hasEncryption&&hasSigning){
          if(!sameIdentity(identity,user.encryptionPublicKey!,user.signingPublicKey!))throw new ApiFailure('KEY_BACKUP_IDENTITY_MISMATCH',409);
        }else{
          const initialized=await api<{user:SelfUser}>('/api/me/crypto-key',{method:'POST',body:{encryptionPublicKey:identity.encryptionPublicKey,signingPublicKey:identity.signingPublicKey}});
          if(!sameIdentity(identity,initialized.user.encryptionPublicKey!,initialized.user.signingPublicKey!))throw new ApiFailure('KEY_BACKUP_IDENTITY_MISMATCH',409);
          restoredUser=initialized.user;
        }
        await saveIdentity(identity);setUser(restoredUser);setCryptoIdentity(identity);setCryptoReady(true);setCryptoProblem('');setRestorePassphrase('');if(keyBackupFileInput.current)keyBackupFileInput.current.value='';await refreshData();announce(t('keyBackupImported',locale));
      }catch(cause){report(cause);}
      finally{setRestorePassphrase('');}
    });
  }

  async function startVoidId() {
    setVoidIdBusy(true);
    setError('');
    try {
      const available = await checkVoidIdAvailability();
      setVoidIdAvailable(available);
      if (!available) return;
      await startVoidIdLogin();
    } catch {
      setVoidIdAvailable(false);
      setError(t('voidIdUnavailable', locale));
    } finally {
      setVoidIdBusy(false);
    }
  }
  async function login(form: AuthForm, signup: boolean) {
    setBusy(true); setError('');
    let createdIdentity=false;
    try {
      let body:unknown=signup?form:{username:form.username,password:form.password};
      if(signup){
        let identity=await loadIdentity(form.username);
        if(!identity){identity=await createIdentity(form.username);await saveIdentity(identity);createdIdentity=true;}
        body={...form,encryptionPublicKey:identity.encryptionPublicKey,signingPublicKey:identity.signingPublicKey};
      }
      const response=signup
        ? await api<{user: SelfUser}>('/api/auth/register', { method:'POST', body })
        : await api<{user: SelfUser}>('/api/auth/login', { method:'POST', body });
      setUser(response.user); setProfileForm({ nickname:response.user.nickname, sparkCallUsername:response.user.sparkCallUsername || '' }); setPrivacy(response.user.privacy); setTab('home');
      void configureCrypto(response.user);
      announce(t(signup ? 'accountCreated' : 'welcomeBack', locale));
    } catch (cause) { if(signup&&createdIdentity&&cause instanceof ApiFailure&&cause.code==='USERNAME_TAKEN')await deleteIdentity(form.username).catch(()=>{});report(cause); }
    finally { setBusy(false); setAuthLoading(false); }
  }
  async function logout() {
    sessionEpochRef.current += 1;
    transferAbortRef.current?.abort();
    try { await api('/api/auth/session',{method:'DELETE'}); } catch { /* Clear local state even when the session endpoint is unavailable. */ }
    setUser(null); setCryptoIdentity(null);setCryptoReady(false);setCryptoFingerprints([]);setCryptoProblem('');setBackupPassphrase('');setBackupPassphraseConfirm('');setRestorePassphrase('');setFailedAttachmentTransfer(null);conversationKeysRef.current.clear();setConversations([]); setFriends([]); setMessages([]); setDrafts({}); setGroupMembers([]); setSelectedId(null); setProfile(null); setTab('home');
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
    if (!conversationId || !messageText.trim()||!cryptoIdentity||!cryptoReady||cryptoProblem==='peerKeyChanged'||!user) return;
    if (sendingMessageIdsRef.current.has(conversationId)) return;
    const sessionEpoch = sessionEpochRef.current;
    const replyTarget=replyToMessageId;
    sendingMessageIdsRef.current.add(conversationId);
    setSendingMessageIds([...sendingMessageIdsRef.current]);
    const body = messageText; setDraft('', conversationId);
    let queuedPayload:QueuedMessage|null=null;
    try {
      const cachedKeys=conversationKeysRef.current.get(conversationId);
      let keys:ConversationKeys;
      if(!navigator.onLine&&cachedKeys)keys=cachedKeys;
      else try{keys=await api<ConversationKeys>(`/api/conversations/${conversationId}/keys`);}
      catch(cause){if(cause instanceof ApiFailure&&cause.code==='NETWORK_ERROR'&&cachedKeys)keys=cachedKeys;else throw cause;}
      try{await pinMemberKeys(keys.members,user.cryptoUserId);}
      catch(cause){if(cause instanceof Error&&cause.message==='PEER_KEY_CHANGED')conversationKeysRef.current.delete(conversationId);throw cause;}
      conversationKeysRef.current.set(conversationId,keys);
      const attachmentIds=attachmentIdsInMessage(body);
      const messageId=crypto.randomUUID().replaceAll('-','').toLowerCase();
      const encryptedPayload=await sealMessage(cryptoIdentity,user.cryptoUserId,conversationId,keys.epoch,messageId,body,attachmentIds,keys.members,replyTarget);
      queuedPayload={id:`${user.username.toLowerCase()}:${messageId}`,username:user.username.toLowerCase(),conversationId,messageId,encryptedPayload,attachmentIds,replyToMessageId:replyTarget,createdAt:new Date().toISOString(),status:'pending'};
      await api(`/api/conversations/${conversationId}/messages`,{method:'POST',body:{messageId,encryptedPayload,attachmentIds,replyToMessageId:replyTarget}});
      if (selectedId === conversationId) setMessages((current)=>[...current,{id:messageId,body,encryptedPayload,attachmentIds,createdAt:new Date().toISOString(),isMine:true,senderUserId:user.cryptoUserId,sender:{username:user.username,nickname:user.nickname,avatarUrl:user.avatarUrl},replyToMessageId:replyTarget,editedAt:null,deletedAt:null,reactions:[]}]);
      setReplyToMessageId(null);
      await refreshData();
    } catch (cause) {
      if(sessionEpochRef.current!==sessionEpoch)return;
      if(cause instanceof ApiFailure&&cause.code==='NETWORK_ERROR'&&queuedPayload){
        try{await saveOutbox(queuedPayload);if(selectedId===conversationId)setMessages((current)=>current.some((item)=>item.id===queuedPayload!.messageId)?current:[...current,{id:queuedPayload!.messageId,body,encryptedPayload:queuedPayload!.encryptedPayload,attachmentIds:queuedPayload!.attachmentIds,createdAt:queuedPayload!.createdAt,isMine:true,senderUserId:user.cryptoUserId,sender:{username:user.username,nickname:user.nickname,avatarUrl:user.avatarUrl},replyToMessageId:queuedPayload!.replyToMessageId,editedAt:null,deletedAt:null,reactions:[],deliveryStatus:'queued'}]);setReplyToMessageId(null);announce(t('messageQueued',locale));}
        catch(storageError){setDraft(body,conversationId);report(storageError);}
      }else{setDraft(body, conversationId);report(cause);}
    }
    finally { sendingMessageIdsRef.current.delete(conversationId); setSendingMessageIds([...sendingMessageIdsRef.current]); }
  }
  async function saveMessageEdit(event:FormEvent,message:ChatMessage){
    event.preventDefault();
    if(!selectedId||!cryptoIdentity||!user||!editText.trim()||cryptoProblem==='peerKeyChanged')return;
    const conversationId=selectedId;const plaintext=editText;
    await withSubmission(async()=>{
      try{
        const keys=await api<ConversationKeys>(`/api/conversations/${conversationId}/keys`);await pinMemberKeys(keys.members,user.cryptoUserId);
        const attachmentIds=attachmentIdsInMessage(plaintext);
        const encryptedPayload=await sealMessage(cryptoIdentity,user.cryptoUserId,conversationId,keys.epoch,message.id,plaintext,attachmentIds,keys.members,message.replyToMessageId);
        const result=await api<{editedAt:string}>(`/api/conversations/${conversationId}/messages/${message.id}`,{method:'PUT',body:{messageId:message.id,encryptedPayload,attachmentIds,replyToMessageId:message.replyToMessageId}});
        setMessages((current)=>current.map((item)=>item.id===message.id?{...item,body:plaintext,encryptedPayload,attachmentIds,editedAt:result.editedAt,encryptionError:false}:item));setEditingMessageId(null);setEditText('');announce(t('messageEdited',locale));
      }catch(cause){report(cause);}
    });
  }
  async function deleteMessage(message:ChatMessage){
    if(!selectedId||!window.confirm(t('deleteMessageConfirm',locale)))return;
    await withSubmission(async()=>{try{await api(`/api/conversations/${selectedId}/messages/${message.id}`,{method:'DELETE'});setMessages((current)=>current.map((item)=>item.id===message.id?{...item,body:'',encryptedPayload:null,attachmentIds:[],deletedAt:new Date().toISOString(),reactions:[]}:item));announce(t('messageDeleted',locale));}catch(cause){report(cause);}});
  }
  async function toggleReaction(message:ChatMessage,emoji:string){
    if(!selectedId||message.deletedAt)return;
    const current=message.reactions.find((reaction)=>reaction.emoji===emoji);
    try{await api(`/api/conversations/${selectedId}/messages/${message.id}/reactions`,{method:current?.reactedByMe?'DELETE':'POST',body:{emoji}});await refreshData();}
    catch(cause){report(cause);}
  }
  async function discardQueuedMessage(message:ChatMessage):Promise<boolean>{
    if(!user||!message.deliveryStatus)return false;
    try{await removeOutbox(user.username,message.id);setMessages((current)=>current.filter((item)=>item.id!==message.id));announce(t('queuedMessageDiscarded',locale));return true;}
    catch(cause){report(cause);return false;}
  }
  async function copyQueuedMessageToDraft(message:ChatMessage){
    if(!user||!message.deliveryStatus||message.encryptionError||!selectedId)return;
    setDraft(message.body,selectedId);if(await discardQueuedMessage(message))announce(t('queuedMessageCopiedToDraft',locale));
  }
  async function uploadAttachment(file?: File,targetConversationId?:string) {
    const conversationId = targetConversationId||selectedId;
    if (!file || !conversationId||!cryptoIdentity||cryptoProblem==='peerKeyChanged'||transferAbortRef.current) return;
    const sessionEpoch = sessionEpochRef.current;
    const mediaId = crypto.randomUUID().replaceAll('-','').toLowerCase();
    const controller=new AbortController();transferAbortRef.current=controller;
    setFailedAttachmentTransfer(null);
    setAttachmentTransfer({kind:'upload',name:file.name,phase:'encrypting',progress:null});
    let uploadAttempted=false;
    try {
      const encrypted=await encryptAttachment(await file.arrayBuffer(),mediaId);
      if(controller.signal.aborted){setFailedAttachmentTransfer({kind:'upload',file,conversationId,name:file.name,cancelled:true});return;}
      const encryptedBytes=new Uint8Array(new ArrayBuffer(encrypted.ciphertext.byteLength));encryptedBytes.set(encrypted.ciphertext);
      const encryptedFile=new File([encryptedBytes.buffer],'encrypted.bin',{type:'application/octet-stream'});
      const form = new FormData(); form.append('purpose','attachment'); form.append('file',encryptedFile); form.append('mediaId',mediaId);
      setAttachmentTransfer({kind:'upload',name:file.name,phase:'uploading',progress:0});
      uploadAttempted=true;
      const result = await apiUploadWithProgress<{url:string}>('/api/media',form,(loaded,total)=>setAttachmentTransfer({kind:'upload',name:file.name,phase:'uploading',progress:total?Math.min(100,Math.round(loaded/total*100)):null}),controller.signal);
      if(controller.signal.aborted){try{await api(`/api/media/${mediaId}`,{method:'DELETE'});}catch{rememberPendingMediaId(mediaId);}setFailedAttachmentTransfer({kind:'upload',file,conversationId,name:file.name,cancelled:true});return;}
      if (sessionEpochRef.current !== sessionEpoch) {
        try { await api(`/api/media/${mediaId}`,{method:'DELETE'}); } catch { rememberPendingMediaId(mediaId); }
        return;
      }
      const uploadedId=result.url.match(/\/api\/media\/([a-f0-9]{32})/i)?.[1]||mediaId;
      const encryptedUrl=`/api/media/${uploadedId}#sc-e2ee=v1.${encrypted.key}.${encrypted.iv}.${encodeBase64UrlText(file.name)}`;
      setDrafts((current) => {
        const draft = current[conversationId] || '';
        return { ...current, [conversationId]:`${draft}${draft.trim() ? '\n' : ''}file<${encryptedUrl}>\n` };
      });
      announce(t('attachmentInserted',locale));
    } catch (cause) { if(uploadAttempted)try { await api(`/api/media/${mediaId}`,{method:'DELETE'}); } catch { rememberPendingMediaId(mediaId); } if(sessionEpochRef.current===sessionEpoch){setFailedAttachmentTransfer({kind:'upload',file,conversationId,name:file.name,cancelled:controller.signal.aborted});if(!controller.signal.aborted)report(cause);} }
    finally { if(transferAbortRef.current===controller)transferAbortRef.current=null;setAttachmentTransfer(null);if (fileInput.current) fileInput.current.value=''; }
  }
  async function downloadEncryptedAttachment(href:string){
    const parsed=new URL(href,window.location.origin);const match=localEncryptedFile.exec(`${parsed.pathname}${parsed.search}${parsed.hash}`);
    const conversationId=selectedId;if(!match||!conversationId||transferAbortRef.current)return;
    const controller=new AbortController();transferAbortRef.current=controller;const sessionEpoch=sessionEpochRef.current;setFailedAttachmentTransfer(null);
    let recoveredName=parsed.searchParams.get('name')||'';if(match[5])try{recoveredName=decodeBase64UrlText(match[5]);}catch{/* Fall back to the legacy query name or generic label. */}
    const name=safeFilename(recoveredName,t('attachment',locale));
    try{
      setAttachmentTransfer({kind:'download',name,phase:'downloading',progress:0});
      const response=await fetch(parsed.pathname,{credentials:'same-origin',signal:controller.signal});
      if(!response.ok)throw new ApiFailure(response.status===404?'NOT_FOUND':'UNKNOWN_ERROR',response.status);
      let ciphertext:ArrayBuffer;
      if(response.body){
        const reader=response.body.getReader();const chunks:Uint8Array[]=[];let received=0;const total=Number(response.headers.get('Content-Length'))||0;
        while(true){const result=await reader.read();if(result.done)break;if(result.value){chunks.push(result.value);received+=result.value.byteLength;setAttachmentTransfer({kind:'download',name,phase:'downloading',progress:total?Math.min(100,Math.round(received/total*100)):null});}}
        const joined=new Uint8Array(new ArrayBuffer(received));let offset=0;for(const chunk of chunks){joined.set(chunk,offset);offset+=chunk.byteLength;}ciphertext=joined.buffer;
      }else ciphertext=await response.arrayBuffer();
      setAttachmentTransfer({kind:'download',name,phase:'decrypting',progress:100});
      const plaintext=await decryptAttachment(ciphertext,match[1]!,match[3]!,match[4]!);
      if(controller.signal.aborted){setFailedAttachmentTransfer({kind:'download',href,conversationId,name,cancelled:true});return;}
      const bytes=new Uint8Array(new ArrayBuffer(plaintext.byteLength));bytes.set(plaintext);
      const objectUrl=URL.createObjectURL(new Blob([bytes.buffer],{type:'application/octet-stream'}));const anchor=document.createElement('a');anchor.href=objectUrl;anchor.download=name;document.body.append(anchor);anchor.click();anchor.remove();window.setTimeout(()=>URL.revokeObjectURL(objectUrl),1000);
    }catch(cause){if(sessionEpochRef.current===sessionEpoch){setFailedAttachmentTransfer({kind:'download',href,conversationId,name,cancelled:controller.signal.aborted});if(!controller.signal.aborted)report(cause);}}
    finally{if(transferAbortRef.current===controller)transferAbortRef.current=null;setAttachmentTransfer(null);}
  }
  function retryAttachmentTransfer(){
    const failed=failedAttachmentTransfer;if(!failed)return;setFailedAttachmentTransfer(null);
    if(failed.kind==='upload')void uploadAttachment(failed.file,failed.conversationId);else void downloadEncryptedAttachment(failed.href);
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
  async function saveWebhook(event:FormEvent){
    event.preventDefault();
    await withSubmission(async()=>{try{await api('/api/me/webhook',{method:'PUT',body:{uri:webhookUri}});setWebhookUri('');setWebhookConfigured(true);announce(t('webhookSaved',locale));}catch(cause){report(cause);}});
  }
  async function clearWebhook(){
    await withSubmission(async()=>{try{await api('/api/me/webhook',{method:'DELETE'});setWebhookUri('');setWebhookConfigured(false);announce(t('webhookCleared',locale));}catch(cause){report(cause);}});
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
  if (voidIdBinding) return <VoidIdBinding locale={locale} onComplete={(nextUser)=>{ setVoidIdBinding(false); const clean=new URL(window.location.href); clean.searchParams.delete('auth_bind'); window.history.replaceState({},'',clean); setUser(nextUser); setProfileForm({nickname:nextUser.nickname,sparkCallUsername:nextUser.sparkCallUsername||''}); setPrivacy(nextUser.privacy); void configureCrypto(nextUser); }} onCancel={()=>{ setVoidIdBinding(false); const clean=new URL(window.location.href); clean.searchParams.delete('auth_bind'); window.history.replaceState({},'',clean); setError(t('oidcBindingCancelled',locale)); }} />;
  if (!user) return <AuthScreen locale={locale} onLocale={changeLocale} onSubmit={login} busy={busy} error={error} voidIdAvailable={voidIdAvailable} voidIdBusy={voidIdBusy} onVoidId={startVoidId} />;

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
          <span className="conversation-copy"><strong>{conversation.kind==='group'?conversation.title:personTitle(conversation.other,locale)}</strong><small>{conversation.lastMessageEncrypted?t('encryptedMessagePreview',locale):conversation.lastMessage?messagePreview(conversation.lastMessage,locale):(conversation.kind==='group'?t('group',locale):t('direct',locale))}</small></span>
          {conversation.kind==='group'&&<span className="kind-dot">G</span>}
        </button>)}
        {!conversations.length&&<p className="sidebar-empty">{t('noConversation',locale)}</p>}
      </div>
      <div className="sidebar-bottom">
        <NavButton icon={<Settings2 size={17}/>} label={t('settings',locale)} active={tab==='settings'} onClick={()=>{setTab('settings');setProfile(null);}} onNavigate={()=>setMobileNavigation(false)} />
      </div>
    </aside>

    <main className="main-area" tabIndex={-1}>
      {cryptoProblem&&<div className="e2ee-banner" role="status">{t(cryptoProblem as TranslationKey,locale)}</div>}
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
              <Button aria-label={t('e2eeSecurity',locale)} aria-expanded={showCryptoDetails} onClick={()=>setShowCryptoDetails((value)=>!value)}><Shield size={15}/><span className="header-action-label">{t('e2eeSecurity',locale)}</span></Button>
              {selectedConversation.kind==='group'&&<>
                <Button aria-label={t('groupMembersTitle',locale)} aria-expanded={showGroupMembers} aria-controls="group-members-panel" onClick={()=>void toggleGroupMembers()}><Users size={15}/><span className="header-action-label">{t('groupMembersTitle',locale)}</span></Button>
                <Button aria-label={t('invitePeople',locale)} onClick={()=>setShowInviteForm((v)=>!v)}><UserPlus size={15}/><span className="header-action-label">{t('invitePeople',locale)}</span></Button>
              </>}
              {selectedConversation.kind==='direct'&&<Button kind="quiet" onClick={blockCurrentConversation} title={t('block',locale)}><Shield size={16}/><span className="desktop-only">{t('block',locale)}</span></Button>}
            </div>
          </header>
          {showCryptoDetails&&<section className="crypto-details" aria-label={t('e2eeSecurity',locale)}><strong>{t('fingerprintNote',locale)}</strong>{cryptoFingerprints.length?cryptoFingerprints.map((item,i)=><div key={`${item.label}-${i}`}><span>{item.label||t('unknownUser',locale)}</span><code>{item.fingerprint}</code></div>):<p>{t('keySetupRequired',locale)}</p>}</section>}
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
            {messagesLoading&&messages.length===0?<div className="empty-state"><div className="empty-icon"><MessageSquare size={24}/></div><h2>{t('messagesLoading',locale)}</h2></div>:messages.length===0?<div className="empty-state"><div className="empty-icon"><MessageSquare size={24}/></div><h2>{t('noMessages',locale)}</h2><p>{selectedConversation.kind==='group'?t('groupInfo',locale):t('chatInfo',locale)}</p></div>:messages.map((item)=>{
              const replyTarget=messages.find((message)=>message.id===item.replyToMessageId);
              return <article key={item.id} className={`message-row ${item.isMine?'mine':''}`}>
                {!item.isMine&&<Avatar url={item.sender.avatarUrl} name={displayName(item.sender,locale)} size="small"/>}
                <div className="message-content">
                  {item.replyToMessageId&&<div className="reply-preview"><Reply size={13}/><span>{t('replyingTo',locale)} {replyTarget?displayName(replyTarget.sender,locale):t('unknownUser',locale)}: {replyTarget?.deletedAt?t('messageDeleted',locale):replyTarget?.body.slice(0,80)||t('replyTargetUnavailable',locale)}</span></div>}
                  <div className="message-meta">{!item.isMine&&<strong>{displayName(item.sender,locale)}</strong>}{item.deliveryStatus==='queued'?<span>{t('messageQueued',locale)}</span>:item.deliveryStatus==='blocked'?<span>{t('messageQueueBlockedLabel',locale)}</span>:item.deletedAt?<span>{t('messageDeleted',locale)}</span>:item.encryptedPayload?<span>{item.encryptionError?t('messageCouldNotDecrypt',locale):t('encrypted',locale)}</span>:<span>{t('legacyPlaintext',locale)}</span>}{item.editedAt&&!item.deletedAt&&<span>{t('editedLabel',locale)}</span>}<time dateTime={item.createdAt}>{formatDate(item.createdAt,locale)}</time></div>
                  <div className={`message-bubble ${item.deletedAt?'message-deleted':''}`}>
                    {item.deletedAt?<span>{t('messageDeleted',locale)}</span>:editingMessageId===item.id?<form className="message-edit-form" onSubmit={(event)=>void saveMessageEdit(event,item)}><textarea aria-label={t('editMessage',locale)} value={editText} onChange={(event)=>setEditText(event.target.value)} maxLength={10000} rows={3}/><div><Button kind="primary" type="submit" disabled={submitting||!editText.trim()}>{t('saveEdit',locale)}</Button><Button type="button" onClick={()=>{setEditingMessageId(null);setEditText('');}}>{t('cancelEdit',locale)}</Button></div></form>:<MarkdownBody body={item.body} locale={locale} onDownload={(href)=>void downloadEncryptedAttachment(href)}/>}
                  </div>
                  {!item.deletedAt&&<div className="message-tools">
                    {item.deliveryStatus?<><Button kind="quiet" onClick={()=>void discardQueuedMessage(item)}><Trash2 size={13}/>{t('discardQueuedMessage',locale)}</Button>{item.deliveryStatus==='blocked'&&!item.encryptionError&&<Button kind="quiet" onClick={()=>void copyQueuedMessageToDraft(item)}>{t('copyQueuedToDraft',locale)}</Button>}</>:<>
                      <Button kind="quiet" onClick={()=>setReplyToMessageId(item.id)}><Reply size={13}/>{t('replyMessage',locale)}</Button>
                      {item.isMine&&!item.encryptionError&&<Button kind="quiet" onClick={()=>{setEditingMessageId(item.id);setEditText(item.body);}}><Pencil size={13}/>{t('editMessage',locale)}</Button>}
                      {item.isMine&&<Button kind="quiet" onClick={()=>void deleteMessage(item)}><Trash2 size={13}/>{t('deleteMessage',locale)}</Button>}
                      <div className="reaction-list">{availableReactions.map((emoji)=>{const reaction=item.reactions.find((entry)=>entry.emoji===emoji);return <Button key={emoji} kind={reaction?.reactedByMe?'primary':'quiet'} aria-pressed={Boolean(reaction?.reactedByMe)} aria-label={`${emoji}${reaction?` ${reaction.count}`:''}`} onClick={()=>void toggleReaction(item,emoji)}>{emoji}{Boolean(reaction?.count)&&<span>{reaction?.count}</span>}</Button>;})}</div>
                    </>}
                  </div>}
                </div>
              </article>;
            })}
          </div>
          <form className="composer" onSubmit={sendMessage}>
            {replyToMessageId&&<div className="reply-composer"><span><Reply size={14}/><strong>{t('replyingTo',locale)} {replyTargetMessage?displayName(replyTargetMessage.sender,locale):t('unknownUser',locale)}</strong><small>{replyTargetMessage?.deletedAt?t('messageDeleted',locale):replyTargetMessage?.body.slice(0,90)||t('replyTargetUnavailable',locale)}</small></span><Button type="button" kind="quiet" onClick={()=>setReplyToMessageId(null)}>{t('cancel',locale)}</Button></div>}
            {attachmentTransfer&&<div className="attachment-transfer" role="status" aria-live="polite"><span>{t(attachmentTransfer.phase==='encrypting'?'encryptingAttachment':attachmentTransfer.phase==='uploading'?'uploadingAttachment':attachmentTransfer.phase==='downloading'?'downloadingAttachment':'decryptingAttachment',locale)}: {attachmentTransfer.name}{attachmentTransfer.progress!==null?` · ${attachmentTransfer.progress}%`:''}</span>{attachmentTransfer.progress!==null&&attachmentTransfer.phase!=='encrypting'&&<progress max="100" value={attachmentTransfer.progress}/>}<Button type="button" kind="quiet" onClick={()=>transferAbortRef.current?.abort()}>{t('cancelTransfer',locale)}</Button></div>}
            {failedAttachmentTransfer&&!attachmentTransfer&&failedAttachmentTransfer.conversationId===selectedId&&<div className="attachment-transfer attachment-transfer-failed" role="status" aria-live="polite"><span>{t(failedAttachmentTransfer.cancelled?'transferCanceled':'transferFailed',locale)}: {failedAttachmentTransfer.name}</span><Button type="button" kind="quiet" onClick={retryAttachmentTransfer}>{t('retryTransfer',locale)}</Button><Button type="button" kind="quiet" onClick={()=>setFailedAttachmentTransfer(null)}>{t('dismissTransfer',locale)}</Button></div>}
            <textarea aria-label={t('messageLabel',locale)} value={messageText} onChange={(e)=>setDraft(e.target.value)} placeholder={t('messagePlaceholder',locale)} maxLength={10000} rows={3} onKeyDown={(e)=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();void sendMessage(e as unknown as FormEvent);}}}/>
            <div className="composer-toolbar"><span className="composer-hint">{t('safeMarkdown',locale)}</span><div><input ref={fileInput} type="file" className="visually-hidden" aria-label={t('chooseFile',locale)} onChange={(e)=>void uploadAttachment(e.target.files?.[0])}/><Button onClick={()=>fileInput.current?.click()} title={t('attach',locale)} aria-label={t('attach',locale)} disabled={!cryptoIdentity||!cryptoReady||cryptoProblem==='peerKeyChanged'||Boolean(attachmentTransfer)}><Paperclip size={16}/></Button><Button kind="primary" type="submit" disabled={!messageText.trim()||sendingMessageIds.includes(selectedId||'')||!cryptoIdentity||!cryptoReady||cryptoProblem==='peerKeyChanged'}><Send size={15}/>{t('send',locale)}</Button></div></div>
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
          <div className="panel-card settings-card key-backup-card"><div className="panel-title"><Shield size={17}/><h2>{t('keyManagement',locale)}</h2></div><p className="form-help">{t('keyBackupHelp',locale)}</p>
            {cryptoProblem==='encryptionIdentitySetup'&&<div className="notice-card"><p>{t('encryptionIdentitySetup',locale)}</p><Button kind="primary" onClick={()=>void initializeEncryptionIdentity()} disabled={submitting}><Shield size={15}/>{t('initializeEncryptionIdentity',locale)}</Button></div>}
            {cryptoIdentity?.recovery&&cryptoReady?<form className="key-backup-form" onSubmit={(event)=>void exportKeyBackup(event)}><label className="field-label">{t('backupPassphrase',locale)}<input type="password" autoComplete="new-password" value={backupPassphrase} onChange={(event)=>setBackupPassphrase(event.target.value)} minLength={12} maxLength={256} required/></label><label className="field-label">{t('backupPassphraseConfirm',locale)}<input type="password" autoComplete="new-password" value={backupPassphraseConfirm} onChange={(event)=>setBackupPassphraseConfirm(event.target.value)} minLength={12} maxLength={256} required/></label><Button kind="primary" type="submit" disabled={submitting||backupPassphrase.length<12||backupPassphrase!==backupPassphraseConfirm}>{t('exportKeyBackup',locale)}</Button></form>:cryptoIdentity&&cryptoReady?<p className="form-help">{t('keyBackupUnavailable',locale)}</p>:null}
            <form className="key-backup-form" onSubmit={(event)=>void restoreKeyBackup(event)}><label className="field-label">{t('keyBackupFile',locale)}<input ref={keyBackupFileInput} type="file" accept=".json,application/json" required/></label><label className="field-label">{t('restorePassphrase',locale)}<input type="password" autoComplete="off" value={restorePassphrase} onChange={(event)=>setRestorePassphrase(event.target.value)} minLength={12} maxLength={256} required/></label><Button type="submit" disabled={submitting||restorePassphrase.length<12}>{t('importKeyBackup',locale)}</Button></form>
          </div>
          <div className="panel-card settings-card"><div className="panel-title"><Shield size={17}/><h2>{t('blockedList',locale)}</h2></div>
            {blocked.length?blocked.map((person)=><div className="blocked-row" key={person.username}><div><strong>{person.nickname||person.username}</strong><small>@{person.username}</small></div><Button onClick={()=>void unblockPerson(person.username)}>{t('unblock',locale)}</Button></div>):<EmptyInline>{t('noBlocks',locale)}</EmptyInline>}
            <div className="notice-card"><strong>{t('privacyHelp',locale)}</strong><p>{t('blockInfo',locale)}</p></div>
          </div>
          <form className="panel-card settings-card" onSubmit={saveWebhook}><div className="panel-title"><Shield size={17}/><h2>{t('webhookTitle',locale)}</h2></div><p className="form-help">{t('webhookHelp',locale)}</p><label className="field-label">{t('webhookUri',locale)}<input type="url" value={webhookUri} onChange={(event)=>setWebhookUri(event.target.value)} required autoComplete="off"/></label><p className="form-help">{webhookConfigured?t('webhookConfigured',locale):t('webhookNotConfigured',locale)}</p><div className="webhook-actions"><Button kind="primary" type="submit" disabled={submitting||!webhookUri.trim()}>{t('saveWebhook',locale)}</Button>{webhookConfigured&&<Button type="button" kind="quiet" onClick={()=>void clearWebhook()} disabled={submitting}>{t('clearWebhook',locale)}</Button>}</div></form>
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
