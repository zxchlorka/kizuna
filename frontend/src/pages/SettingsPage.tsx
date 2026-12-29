import { useEffect, useState } from 'react'
import { ArrowLeft, Github, Mail, Monitor, Moon, Send, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useNavigate } from 'react-router-dom'
import { CreateLinkDialog } from '@/components/links/CreateLinkDialog'
import { LinkSettingsList } from '@/components/links/LinkSettingsList'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useConnectionStore } from '@/stores/connections'
import { useLinksStore } from '@/stores/links'
import { useToastStore } from '@/stores/toast'
import type { LinkRecord } from '@/types/api'
import { findConnection } from '@/lib/databaseConnection'

const THEMES = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
] as const

const CONTACTS = [
  { label: 'GitHub', value: 'zxchlorka/kizuna', href: 'https://github.com/zxchlorka/kizuna', icon: Github },
  { label: 'Email', value: 'qartem14@gmail.com', href: 'mailto:qartem14@gmail.com', icon: Mail },
  { label: 'Telegram', value: '@zxchlorka_2', href: 'https://t.me/zxchlorka_2', icon: Send },
] as const

export default function SettingsPage() {
  const navigate = useNavigate()
  const { theme, setTheme } = useTheme()
  const links = useLinksStore((state) => state.links)
  const fetchLinks = useLinksStore((state) => state.fetch)
  const removeLink = useLinksStore((state) => state.remove)
  const fetchConnections = useConnectionStore((state) => state.fetch)
  const connections = useConnectionStore((state) => state.connections)
  // This list spans every connection, so naming both ends is what makes two
  // otherwise identical-looking links tellable apart.
  const connectionName = (id: string) => findConnection(connections, id)?.name ?? id
  const pushToast = useToastStore((state) => state.push)
  const [editing, setEditing] = useState<LinkRecord | null>(null)

  useEffect(() => {
    void fetchLinks().catch(() => undefined)
    void fetchConnections().catch(() => undefined)
  }, [fetchLinks, fetchConnections])

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b border-border/60 bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-6">
          <div>
            <p className="text-sm font-medium text-foreground">Settings</p>
            <p className="text-xs text-muted-foreground">Application preferences</p>
          </div>
          <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs" onClick={() => navigate(-1)}>
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-10">
        <div className="rounded-lg border border-border bg-card p-6">
          <div className="mb-5">
            <p className="text-sm font-medium text-foreground">Theme</p>
            <p className="mt-1 text-xs text-muted-foreground">Switch between light, dark, and system appearance.</p>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {THEMES.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                onClick={() => setTheme(value)}
                className={cn(
                  'flex items-center gap-3 rounded-sm border px-4 py-4 text-left transition-colors',
                  theme === value
                    ? 'border-border bg-secondary text-foreground'
                    : 'border-border bg-background hover:border-foreground/20 hover:bg-secondary'
                )}
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-sm border border-border bg-muted/20">
                  <Icon className="h-4 w-4 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-sm">{label}</p>
                  <p className="text-xs text-muted-foreground">{value === 'system' ? 'Follow OS setting' : `${label} mode only`}</p>
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="mt-6 rounded-lg border border-border bg-card p-6">
          <div className="mb-5">
            <p className="text-sm font-medium text-foreground">Cross-source links</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Right-click a Kafka message, or a field inside an expanded one, to open a linked Redis key or Postgres
              row. Create links from that menu; edit and remove them here.
            </p>
          </div>
          {links.length === 0 ? (
            <p className="text-xs text-muted-foreground">No links yet.</p>
          ) : (
            <LinkSettingsList
              links={links}
              connections={connections}
              connectionName={connectionName}
              onEdit={setEditing}
              onDelete={(link) =>
                void removeLink(link.id).catch((error) =>
                  pushToast({ tone: 'error', title: 'Delete failed', message: (error as Error).message })
                )
              }
            />
          )}
          <CreateLinkDialog
            open={editing !== null}
            editLink={editing ?? undefined}
            onOpenChange={(next) => {
              if (!next) setEditing(null)
            }}
          />
        </div>

        <div className="mt-6 rounded-lg border border-border bg-card p-6">
          <div className="mb-5">
            <p className="text-sm font-medium text-foreground">About</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Kizuna is open source. Send questions and suggestions by email or on Telegram.
            </p>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {CONTACTS.map(({ label, value, href, icon: Icon }) => (
              <a
                key={label}
                href={href}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-3 rounded-sm border border-border bg-background px-4 py-4 transition-colors hover:border-foreground/20 hover:bg-secondary"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-sm border border-border bg-muted/20">
                  <Icon className="h-4 w-4 text-muted-foreground" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm">{label}</p>
                  <p className="truncate text-xs text-muted-foreground">{value}</p>
                </div>
              </a>
            ))}
          </div>
        </div>
      </main>
    </div>
  )
}
