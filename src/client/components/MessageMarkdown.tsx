import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import { FileText } from 'lucide-react';
import { t, type Locale } from '../i18n.js';
import { decodeBase64UrlText, localEncryptedFile } from '../message-links.js';

export type MessageMarkdownProps = {
  body: string;
  locale: Locale;
  onDownload: (href: string) => void;
};

function markdownSource(body: string, locale: Locale): string {
  return body.replace(/file<([^<>]*)>/g, (full, url: string) => {
    let parsed: URL;
    try { parsed = new URL(url, window.location.origin); } catch { return full; }
    const local = /^\/api\/media\/[a-f0-9]{32}(?:\?name=[^?&#]*)?$/i.test(url) || localEncryptedFile.test(url);
    if (!local && !['https:', 'http:'].includes(parsed.protocol)) return full;
    let name = (local ? parsed.searchParams.get('name') || t('attachment', locale) : null) || parsed.pathname.split('/').filter(Boolean).at(-1) || parsed.hostname || 'file';
    try { name = decodeURIComponent(name); } catch { /* Keep the encoded segment as a safe fallback. */ }
    name = name.replaceAll('[', '').replaceAll(']', '').replaceAll('`', '').slice(0, 70) || 'file';
    const href = url.replace(/[<>]/g, '');
    const encrypted = localEncryptedFile.exec(url);
    if (encrypted?.[5]) try { name = decodeBase64UrlText(encrypted[5]); } catch { /* Ignore invalid encrypted filename metadata. */ }
    const label = local ? name : `${t('attachment', locale)}: ${name}`;
    return `[${label.replace(/([\\()[\]])/g, '\\$1')}](<${href}>)`;
  });
}

export function MessageMarkdown({ body, locale, onDownload }: MessageMarkdownProps) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]} components={{
    a: ({ href, children }) => {
      const isEncryptedFile = Boolean(href && localEncryptedFile.test(href));
      const isLocalFile = Boolean(href && (/^\/api\/media\/[a-f0-9]{32}(?:\?name=[^?&#]*)?$/i.test(href) || isEncryptedFile));
      return <a className={isLocalFile ? 'file-chip' : undefined} href={href} target={isLocalFile ? undefined : '_blank'} rel={isLocalFile ? undefined : 'noopener noreferrer'} onClick={isEncryptedFile && href ? (event) => { event.preventDefault(); onDownload(href); } : undefined}>{isLocalFile && <FileText size={14} />}{children}</a>;
    },
  }}>{markdownSource(body, locale)}</ReactMarkdown>;
}
