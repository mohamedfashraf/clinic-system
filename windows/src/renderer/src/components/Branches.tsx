import { useEffect, useState } from 'react'
import { ActionIcon, Badge, Button, Card, Checkbox, Group, Modal, NumberInput, Select, Stack, Table, Text, TextInput, Tooltip } from '@mantine/core'
import { ArrowLeftRight, MapPin, PackagePlus, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Batch, Branch, Product, ProductWithStock } from '@shared/types'
import { call, showError, showOk } from '../api'
import { TableBox } from './TableBox'
import { useKept } from '../kept'
import { useLiveTick } from '../live'
import { pulse } from '../pulse'
import { useSession } from '../session'
import { confirmAction } from './common'
import { L } from './FieldLabel'
import { ListSkeleton } from './Loading'

/*
 * Branches: places where stock is kept. Each has its own boxes, and only the products
 * chosen for it. With only the
 * main one, nothing about branches shows on the stock and sale screens; it appears by itself with the second one.
 */

export interface Branches {
  list: Branch[]
  /** More than one: show where things are. */
  many: boolean
  name: (id: number | null | undefined) => string
}

export function useBranches(): Branches {
  const { t } = useTranslation()
  const tick = useLiveTick()
  const [list, setList] = useState<Branch[]>([])
  useEffect(() => {
    call<Branch[]>('branches:list').then(setList).catch(showError)
  }, [tick])
  return { list, many: list.length > 1, name: (id) => list.find((b) => b.id === id)?.name || t(id === 1 ? 'branches.main' : 'branches.removed') }
}

const KEY = 'cm.branch'
/** The branch this device works in: remembered here, not shared with the others. */
export function useMyBranch(b: Branches): [number, (id: number) => void] {
  const [id, setId] = useState(() => Number(localStorage.getItem(KEY)) || 1)
  const set = (v: number): void => {
    localStorage.setItem(KEY, String(v))
    setId(v)
  }
  return [b.list.length === 0 || b.list.some((x) => x.id === id) ? id : 1, set]
}

export function BranchSelect({ b, value, onChange, all, label, w, not }: {
  b: Branches
  value: number | null
  onChange: (id: number | null) => void
  /** Also offer "All branches" (null). */
  all?: boolean
  label?: JSX.Element
  w?: number
  /** Not offered. */
  not?: number | null
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <Select
      w={w}
      label={label}
      aria-label={t('branches.branch')}
      leftSection={<MapPin size={16} />}
      allowDeselect={false}
      data={[...(all ? [{ value: '', label: t('branches.all') }] : []), ...b.list.filter((x) => x.id !== not).map((x) => ({ value: String(x.id), label: b.name(x.id) }))]}
      value={value === null ? (all ? '' : null) : String(value)}
      onChange={(v) => onChange(v ? Number(v) : null)}
      comboboxProps={{ transitionProps: { duration: 0 } }}
    />
  )
}

/** Choose from the products the clinic already has: the ones this branch keeps too. They come without stock. */
export function AddProducts({ opened, branch, name, onClose, onAdded }: { opened: boolean; branch: number | null; name: string; onClose: () => void; onAdded: () => void }): JSX.Element {
  const { t } = useTranslation()
  const [found, setRows] = useState<ProductWithStock[] | null>(null)
  const rows = found ?? []
  const [on, setOn] = useState<number[]>([])
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!opened || branch === null) return
    setOn([])
    setQ('')
    setRows(null)
    call<ProductWithStock[]>('products:list').then((r) => setRows(r.filter((p) => !p.branch_ids.includes(branch)))).catch(showError)
  }, [opened, branch])
  const shown = rows.filter((p) => `${p.name} ${p.brand ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  const all = shown.length > 0 && shown.every((p) => on.includes(p.id))
  return (
    <Modal opened={opened} onClose={onClose} title={t('branches.addProductsTo', { name })} size="md">
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (!on.length) return
          setBusy(true)
          try {
            await call('branches:addProducts', { branchId: branch, productIds: on })
            showOk(t('common.saved'))
            onAdded()
            onClose()
          } catch (err) {
            showError(err)
          } finally {
            setBusy(false)
          }
        }}
      >
        <Stack gap="sm">
          <Text size="sm" c="dimmed">{t(!found || rows.length ? 'branches.pickHint' : 'branches.hasAll')}</Text>
          {!found && <ListSkeleton rows={4} />}
          {rows.length > 0 && (
            <>
              <TextInput leftSection={<Search size={16} />} placeholder={t('common.search')} aria-label={t('common.search')} value={q} onChange={(e) => setQ(e.currentTarget.value)} />
              <Checkbox
                label={t('branches.selectAll')}
                checked={all}
                indeterminate={!all && shown.some((p) => on.includes(p.id))}
                onChange={() => setOn(all ? on.filter((id) => !shown.some((p) => p.id === id)) : [...new Set([...on, ...shown.map((p) => p.id)])])}
              />
              <div className="pick-list">
                {shown.map((p) => (
                  <Checkbox
                    key={p.id}
                    checked={on.includes(p.id)}
                    onChange={() => setOn(on.includes(p.id) ? on.filter((x) => x !== p.id) : [...on, p.id])}
                    label={<>{p.name}{p.brand && <Text span size="xs" c="dimmed"> · {p.brand}</Text>}</>}
                  />
                ))}
              </div>
            </>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" loading={busy} disabled={!on.length} leftSection={<PackagePlus size={16} />}>{t('branches.addN', { n: on.length })}</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  )
}

/** Bring boxes (all the same: one product, one branch) to another branch. */
export function MoveBoxes({ boxes: open, product, b, onClose, onMoved }: { boxes: Batch[] | null; product: Product; b: Branches; onClose: () => void; onMoved: () => void }): JSX.Element {
  const { t } = useTranslation()
  const boxes = useKept(open)
  const [n, setN] = useState<number | string>(1)
  const [to, setTo] = useState<number | null>(null)
  const from = boxes?.[0].branch_id ?? null
  useEffect(() => {
    if (!open) return
    setN(open.length)
    const others = b.list.filter((x) => x.id !== open[0].branch_id)
    setTo(others.length === 1 ? others[0].id : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const max = boxes?.length ?? 1
  const ok = !!to && Number(n) >= 1 && Number(n) <= max
  return (
    <Modal opened={!!open} onClose={onClose} title={`${t('branches.move')} — ${product.name}`} size="sm">
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (!ok) return
          try {
            await call('products:moveBoxes', { ids: boxes!.slice(0, Number(n)).map((x) => x.id), to })
            showOk(t('common.saved'))
            onMoved()
            onClose()
          } catch (err) {
            showError(err)
          }
        }}
      >
        <Stack>
          <Text size="sm" c="dimmed">{t('branches.from', { name: b.name(from) })}</Text>
          <BranchSelect b={b} label={<L k="branches.to" />} value={to} onChange={setTo} not={from} />
          {max > 1 && <NumberInput label={<L k="branches.howMany" v={{ n: String(max) }} />} value={n} onChange={setN} min={1} max={max} allowDecimal={false} />}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={!ok} leftSection={<ArrowLeftRight size={16} />}>{t('branches.moveNow')}</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  )
}

function BranchModal({ branch: open, onClose, onAdded }: { branch: { id?: number; name: string } | null; onClose: () => void; onAdded: (id: number) => void }): JSX.Element {
  const { t } = useTranslation()
  const branch = useKept(open)
  const [name, setName] = useState('')
  useEffect(() => {
    if (open) setName(open.name)
  }, [open])
  return (
    <Modal opened={!!open} onClose={onClose} title={branch?.id ? t('branches.rename') : t('branches.add')} size="sm">
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          try {
            const id = await call<number>('branches:save', { id: branch?.id, name })
            showOk(t('common.saved'))
            onClose()
            if (branch?.id) pulse(`branch-${id}`)
            else onAdded(id)
          } catch (err) {
            showError(err)
          }
        }}
      >
        <Stack>
          <TextInput label={<L k="branches.name" />} placeholder={branch?.id === 1 ? t('branches.main') : t('branches.example')} value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={40} required data-autofocus />
          {!branch?.id && <Text size="xs" c="dimmed">{t('branches.addHint')}</Text>}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={!name.trim()}>{t('common.save')}</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  )
}

/** Inventory > Branches. `onOpen` shows the products of one; `onAdded` a new one, to choose its products. */
export function BranchesTab({ b, onOpen, onAdded }: { b: Branches; onOpen: (id: number) => void; onAdded: (id: number) => void }): JSX.Element {
  const { t } = useTranslation()
  const { isAdmin } = useSession()
  const [editing, setEditing] = useState<{ id?: number; name: string } | null>(null)
  const remove = async (x: Branch): Promise<void> => {
    if (!(await confirmAction({ title: t('common.delete'), message: t('branches.deleteConfirm', { name: b.name(x.id) }), danger: true }))) return
    call('branches:delete', x.id).catch(showError)
  }
  return (
    <Card withBorder className="fill fits">
      <Group justify="space-between" mb="sm" wrap="nowrap">
        <Text size="sm" c="dimmed">{t('branches.hint')}</Text>
        {isAdmin && <Button size="xs" style={{ flexShrink: 0 }} leftSection={<Plus size={14} />} onClick={() => setEditing({ name: '' })}>{t('branches.add')}</Button>}
      </Group>
      <TableBox>
        <Table highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('branches.branch')}</Table.Th>
              <Table.Th w={160}>{t('inventory.boxes')}</Table.Th>
              {isAdmin && <Table.Th w={100} />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {b.list.map((x) => (
              <Table.Tr key={x.id} data-pulse={`branch-${x.id}`} className="clickable-row" onClick={() => onOpen(x.id)}>
                <Table.Td fw={500}>
                  <Group gap={8} wrap="nowrap">
                    <MapPin size={16} style={{ flexShrink: 0 }} />
                    {b.name(x.id)}
                    {x.id === 1 && !!x.name && <Badge size="xs" variant="light" color="gray">{t('branches.mainShort')}</Badge>}
                  </Group>
                </Table.Td>
                <Table.Td className="num">{x.boxes}</Table.Td>
                {isAdmin && (
                  <Table.Td onClick={(e) => e.stopPropagation()}>
                    <Group gap={4} justify="flex-end" wrap="nowrap">
                      <Tooltip label={t('branches.rename')}>
                        <ActionIcon variant="subtle" aria-label={t('branches.rename')} onClick={() => setEditing({ id: x.id, name: x.name })}><Pencil size={16} /></ActionIcon>
                      </Tooltip>
                      {x.id !== 1 && (
                        <Tooltip label={t('common.delete')}>
                          <ActionIcon variant="subtle" color="red" aria-label={t('common.delete')} onClick={() => void remove(x)}><Trash2 size={16} /></ActionIcon>
                        </Tooltip>
                      )}
                    </Group>
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        {b.list.length === 0 && <ListSkeleton rows={2} />}
        <BranchModal branch={editing} onClose={() => setEditing(null)} onAdded={onAdded} />
      </TableBox>
    </Card>
  )
}
