import { Component, type ReactNode } from 'react'
import { Button, Stack, Text, Title } from '@mantine/core'
import { RotateCcw } from 'lucide-react'
import i18n from '../i18n'

/**
 * When a page breaks while drawing, it shows a calm message with a reload button instead of a blank window.
 * The technical details go to the console (the developer log); the data is never touched.
 * `resetKey`: a new value (another page opened) tries the page again.
 * `plain`: outside the theme (around the whole app), so plain HTML in the app's colours.
 */
export class CrashGuard extends Component<{ children: ReactNode; resetKey?: string; plain?: boolean }, { broken: boolean; key?: string }> {
  state = { broken: false, key: this.props.resetKey }

  static getDerivedStateFromError(): { broken: boolean } {
    return { broken: true }
  }

  static getDerivedStateFromProps(p: { resetKey?: string }, s: { broken: boolean; key?: string }): { broken: boolean; key?: string } | null {
    return p.resetKey !== s.key ? { broken: false, key: p.resetKey } : null
  }

  componentDidCatch(error: unknown, info: { componentStack?: string | null }): void {
    console.error('[page crash]', error, info.componentStack ?? '')
  }

  render(): ReactNode {
    if (!this.state.broken) return this.props.children
    if (this.props.plain)
      return (
        <div role="alert" dir={i18n.dir()} style={{ minHeight: '100vh', display: 'grid', placeContent: 'center', gap: 8, textAlign: 'center', fontFamily: 'Cairo, system-ui, sans-serif', padding: 24 }}>
          <div style={{ fontSize: 18, fontWeight: 600 }}>{i18n.t('crash.title')}</div>
          <div style={{ fontSize: 14, opacity: 0.65 }}>{i18n.t('crash.text')}</div>
          <button onClick={() => location.reload()} style={{ justifySelf: 'center', marginTop: 8, padding: '8px 16px', borderRadius: 'var(--cm-corner)', border: 0, background: '#18181b', color: '#fafafa', font: 'inherit', fontSize: 14, cursor: 'pointer' }}>
            {i18n.t('crash.reload')}
          </button>
        </div>
      )
    return (
      <Stack align="center" justify="center" gap="xs" py={64} px="md" role="alert" style={{ textAlign: 'center' }}>
        <Title order={4} fw={600}>{i18n.t('crash.title')}</Title>
        <Text size="sm" c="dimmed">{i18n.t('crash.text')}</Text>
        <Button mt="xs" size="sm" leftSection={<RotateCcw size={16} />} onClick={() => location.reload()}>
          {i18n.t('crash.reload')}
        </Button>
      </Stack>
    )
  }
}
