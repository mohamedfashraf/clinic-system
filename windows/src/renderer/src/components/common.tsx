import { L } from './FieldLabel'
import { Swap } from './Swap'
import { useEffect, useState, type ReactNode } from 'react'
import { Alert, Button, Group, Modal, PasswordInput, Select, Stack, Text, Title, CopyButton } from '@mantine/core'
import { modals } from '@mantine/modals'
import { Check, TriangleAlert as IconAlertTriangle, Copy as IconCopy, Printer as IconPrinter } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Person } from './Person'
import type { PatientListRow } from '@shared/types'
import { call, errorText, showError, showOk } from '../api'
import { patientLine } from '../format'
import i18n from '../i18n'

export function PageHeader({ title, children }: { title: string; children?: ReactNode }): JSX.Element {
  return (
    <Group justify="space-between" mb="md" wrap="wrap" className="page-header">
      <Title order={2}>{title}</Title>
      <Group gap="xs">{children}</Group>
    </Group>
  )
}

/** Ask for a password in a modal. Resolves to the password, or null if cancelled.
 *  With `run`, the modal stays open while it works (spinning button) and closes only when it succeeded; an error
 *  (a wrong password...) is shown in the modal so the person can try again. */
export function askPassword(opts: { title: string; label?: string; description?: string; run?: (password: string) => Promise<unknown> }): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false
    const id = modals.open({
      title: opts.title,
      onClose: () => { if (!done) resolve(null) },
      children: (
        <PasswordPrompt
          label={opts.label ?? i18n.t('auth.password')}
          description={opts.description}
          run={opts.run}
          onDone={(v) => {
            done = true
            resolve(v)
            modals.close(id)
          }}
        />
      )
    })
  })
}

function PasswordPrompt({ label, description, run, onDone }: { label: string; description?: string; run?: (password: string) => Promise<unknown>; onDone: (v: string | null) => void }): JSX.Element {
  const { t } = useTranslation()
  const [v, setV] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        if (!v || busy) return
        if (!run) return onDone(v)
        setBusy(true)
        setError(null)
        try {
          await run(v)
          onDone(v)
        } catch (err) {
          setError(errorText(err))
          setBusy(false)
        }
      }}
    >
      <Stack>
        {description && <Text size="sm">{description}</Text>}
        <PasswordInput label={label} value={v} onChange={(e) => { setV(e.currentTarget.value); setError(null) }} error={error} disabled={busy} autoFocus data-autofocus />
        <Group justify="flex-end">
          <Button variant="default" onClick={() => onDone(null)} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={!v} loading={busy}>
            {t('common.confirm')}
          </Button>
        </Group>
      </Stack>
    </form>
  )
}

/** Searchable patient picker that queries the database as you type. */
export function PatientPicker({
  value,
  onChange,
  label,
  autoFocus
}: {
  value: number | null
  onChange: (id: number | null, p?: PatientListRow) => void
  label?: ReactNode
  autoFocus?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState<PatientListRow[]>([])
  // In the closed box: name and phone (two patients can share a name).
  const chosenLabel = (p: PatientListRow): string => [p.full_name, p.phone].filter(Boolean).join('  ·  ')

  useEffect(() => {
    let alive = true
    const h = setTimeout(() => {
      // The box shows the chosen patient: that text is not a search.
      const chosen = rows.find((p) => p.id === value)
      call<{ rows: PatientListRow[] }>('patients:search', { q: chosen && search === chosenLabel(chosen) ? '' : search, limit: 20 })
        .then((r) => {
          if (!alive) return
          setRows((prev) => {
            const keep = prev.find((p) => p.id === value)
            return keep && !r.rows.some((x) => x.id === keep.id) ? [keep, ...r.rows] : r.rows
          })
        })
        .catch(showError)
    }, 200)
    return () => {
      alive = false
      clearTimeout(h)
    }
  }, [search, value])

  useEffect(() => {
    if (value && !rows.some((r) => r.id === value)) {
      call<PatientListRow>('patients:get', value)
        .then((p) => setRows((prev) => [{ ...p, balance: [], last_visit: null }, ...prev]))
        .catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  return (
    <Select
      label={label}
      placeholder={t('invoice.choosePatient')}
      searchable
      clearable
      autoFocus={autoFocus}
      filter={({ options }) => options}
      searchValue={search}
      onSearchChange={setSearch}
      nothingFoundMessage={t('common.none')}
      // No open/close animation: avoids the list flashing in the wrong place when leaving the page.
      comboboxProps={{ transitionProps: { duration: 0 } }}
      data={rows.map((p) => ({
        value: String(p.id),
        label: chosenLabel(p)
      }))}
      renderOption={({ option }) => {
        const p = rows.find((r) => String(r.id) === option.value)
        return <Person name={p?.full_name} sub={p && <span className="ltr num">{patientLine(p)}</span>} />
      }}
      value={value ? String(value) : null}
      onChange={(v) => {
        const id = v ? Number(v) : null
        onChange(id, rows.find((r) => r.id === id))
      }}
    />
  )
}

/** Shows a freshly created recovery code with copy/print and a strong warning. */
export function RecoveryCodeBox({ code, clinic }: { code: string; clinic: string }): JSX.Element {
  const { t } = useTranslation()
  return (
    <Stack>
      <Alert color="orange" icon={<IconAlertTriangle />} title={t('setup.recoveryTitle')}>
        {t('setup.recoveryWarning')}
      </Alert>
      <Text className="recovery-code" fw={700} p="md" style={{ border: '2px dashed var(--mantine-color-orange-6)', borderRadius: "var(--mantine-radius-sm)" }}>
        {code}
      </Text>
      <Group justify="center">
        <CopyButton value={code}>
          {({ copied, copy }) => (
            <Button variant="light" leftSection={<Swap k={copied}>{copied ? <Check size={16} /> : <IconCopy size={16} />}</Swap>} onClick={copy}>
              {copied ? t('common.copied') : t('common.copy')}
            </Button>
          )}
        </CopyButton>
        <Button
          variant="light"
          leftSection={<IconPrinter size={16} />}
          onClick={() =>
            call('auth:printRecovery', { code, clinic, title: t('setup.recoveryTitle'), note: t('setup.recoveryWarning') }).catch(showError)
          }
        >
          {t('setup.printCode')}
        </Button>
      </Group>
    </Stack>
  )
}

export function ChangePasswordModal({ opened, onClose }: { opened: boolean; onClose: () => void }): JSX.Element {
  const { t } = useTranslation()
  const [oldPw, setOld] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false)
  const mismatch = pw2.length > 0 && pw !== pw2
  return (
    <Modal opened={opened} onClose={onClose} title={t('nav.changePassword')}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          try {
            await call('auth:changePassword', { oldPassword: oldPw, newPassword: pw })
            onClose()
            setOld('')
            setPw('')
            setPw2('')
            showOk(t('auth.passwordChanged'))
          } catch (err) {
            showError(err)
          } finally {
            setBusy(false)
          }
        }}
      >
        <Stack>
          <PasswordInput label={<L k="auth.oldPassword" />} value={oldPw} onChange={(e) => setOld(e.currentTarget.value)} required />
          <PasswordInput label={<L k="auth.newPassword" />} description={t('auth.weakPassword')} value={pw} onChange={(e) => setPw(e.currentTarget.value)} required />
          <PasswordInput
            label={<L k="auth.confirmPassword" />}
            value={pw2}
            onChange={(e) => setPw2(e.currentTarget.value)}
            error={mismatch ? t('auth.passwordsDontMatch') : undefined}
            required
          />
          <Button type="submit" loading={busy} disabled={pw.length < 8 || pw !== pw2}>
            {t('common.save')}
          </Button>
        </Stack>
      </form>
    </Modal>
  )
}

export function confirmAction(opts: { title: string; message: string; confirm?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) =>
    modals.openConfirmModal({
      title: opts.title,
      children: <Text size="sm">{opts.message}</Text>,
      labels: { confirm: opts.confirm ?? i18n.t('common.confirm'), cancel: i18n.t('common.cancel') },
      confirmProps: opts.danger ? { color: 'red' } : undefined,
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false),
      onClose: () => resolve(false)
    })
  )
}
