import { L } from './FieldLabel'
import { useEffect, useState } from 'react'
import { Button, Group, Modal, Select, SimpleGrid, Stack, Textarea, TextInput, Text } from '@mantine/core'
import { DateInput } from '@mantine/dates'
import { useTranslation } from 'react-i18next'
import type { Patient, PatientInput } from '@shared/types'
import { call, showError, showOk } from '../api'
import { parseYmd, ymd, fileNo } from '../format'

const EMPTY: PatientInput = {
  file_no: '',
  full_name: '',
  phone: '',
  alt_phone: '',
  gender: null,
  birth_date: null,
  national_id: '',
  address: '',
  how_heard: null,
  allergies: '',
  medical_notes: ''
}

const SOURCES = ['facebook', 'instagram', 'tiktok', 'google', 'friend', 'doctor', 'other']

export default function PatientForm({
  opened,
  onClose,
  patient,
  onSaved
}: {
  opened: boolean
  onClose: () => void
  patient?: Patient | null
  onSaved: (id: number) => void
}): JSX.Element {
  const { t } = useTranslation()
  const [f, setF] = useState<PatientInput>(EMPTY)
  const [busy, setBusy] = useState(false)
  const [nextNo, setNextNo] = useState('')

  useEffect(() => {
    if (opened) setF(patient ? { ...EMPTY, ...patient } : EMPTY)
    // New patient: show the number the app will assign (read-only).
    if (opened && !patient) call<string>('patients:nextFileNo').then(setNextNo).catch(() => setNextNo(''))
  }, [opened, patient])

  const set = <K extends keyof PatientInput>(k: K, v: PatientInput[K]): void => setF((p) => ({ ...p, [k]: v }))
  const tx = (k: keyof PatientInput) => ({
    value: (f[k] as string) ?? '',
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(k, e.currentTarget.value)
  })

  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      let id: number
      if (patient) {
        await call('patients:update', { id: patient.id, data: f })
        id = patient.id
      } else id = await call<number>('patients:create', f)
      showOk(t('common.saved'))
      onSaved(id)
      onClose()
    } catch (e) {
      showError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal opened={opened} onClose={onClose} title={patient ? t('patients.edit') : t('patients.add')} size="xl">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <Stack>
          <SimpleGrid cols={3}>
            <TextInput label={<L k="patients.fullName" />} required data-autofocus {...tx('full_name')} style={{ gridColumn: 'span 2' }} />
            <TextInput
              label={<L k="patients.fileNo" />}
              value={fileNo(patient ? patient.file_no : nextNo)}
              // "Automatic" sits inside the box (not as a line under the label) so it lines up with the name field.
              rightSection={patient ? undefined : <Text size="xs" c="dimmed">{t('patients.autoFileNo')}</Text>}
              rightSectionWidth={90}
              readOnly
              variant="filled"
              tabIndex={-1}
              styles={{ input: { cursor: 'default', fontWeight: 600 } }}
            />
            <TextInput label={<L k="patients.phone" />} classNames={{ input: 'ltr' }} required {...tx('phone')} />
            <TextInput label={<L k="patients.altPhone" />} classNames={{ input: 'ltr' }} {...tx('alt_phone')} />
            <Select
              label={<L k="patients.gender" />}
              data={[
                { value: 'female', label: t('patients.female') },
                { value: 'male', label: t('patients.male') }
              ]}
              value={f.gender}
              onChange={(v) => set('gender', v)}
              clearable
            />
            <DateInput
              label={<L k="patients.birthDate" />}
              value={parseYmd(f.birth_date)}
              onChange={(d) => set('birth_date', ymd(d as Date | null))}
              valueFormat="YYYY-MM-DD"
              clearable
              maxDate={new Date()}
            />
            <TextInput label={<L k="patients.nationalId" />} classNames={{ input: 'ltr' }} {...tx('national_id')} />
            <Select
              label={<L k="patients.howHeard" />}
              data={SOURCES.map((s) => ({ value: s, label: t(`patients.referral.${s}`) }))}
              value={f.how_heard}
              onChange={(v) => set('how_heard', v)}
              clearable
            />
          </SimpleGrid>
          <TextInput label={<L k="patients.address" />} {...tx('address')} />
          <SimpleGrid cols={2}>
            <Textarea label={<L k="patients.allergies" />} autosize minRows={2} {...tx('allergies')} />
            <Textarea label={<L k="patients.medicalNotes" />} autosize minRows={2} {...tx('medical_notes')} />
          </SimpleGrid>
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" loading={busy}>
              {t('common.save')}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  )
}
