import { Checkbox, Stack, Switch } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import type { User } from '@shared/types'
import { L } from './FieldLabel'

/** Who may log in on a PC: everyone, or the ticked people. */
export function WhoPicker({ users, value, onChange }: { users: User[]; value: number[] | null; onChange: (v: number[] | null) => void }): JSX.Element {
  useTranslation()
  return (
    <Stack gap={8}>
      <Switch label={<L k="sync.everyone" />} checked={value === null} onChange={(e) => onChange(e.currentTarget.checked ? null : [])} />
      {value !== null && (
        <Checkbox.Group value={value.map(String)} onChange={(v) => onChange(v.map(Number))}>
          <div className="page-picks">
            {users.filter((u) => u.active).map((u) => <Checkbox key={u.id} value={String(u.id)} label={`${u.display_name} (${u.username})`} />)}
          </div>
        </Checkbox.Group>
      )}
    </Stack>
  )
}
