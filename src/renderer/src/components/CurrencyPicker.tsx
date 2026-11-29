import { Group, Select } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { currencyLabel } from '../format'

/** Which currency a chart shows. Hidden while every sale is in the main currency. */
export function CurrencyPicker({ currencies, value, onChange }: { currencies: string[]; value: string; onChange: (v: string) => void }): JSX.Element | null {
  const { t } = useTranslation()
  if (currencies.length <= 1) return null
  return (
    <Group gap={6} wrap="nowrap">
      <Select
        size="xs"
        w={100}
        aria-label={t('dashboard.showIn')}
        allowDeselect={false}
        value={value}
        onChange={(v) => onChange(v ?? value)}
        data={currencies.map((c) => ({ value: c, label: currencyLabel(c) }))}
        comboboxProps={{ transitionProps: { duration: 0 } }}
      />
    </Group>
  )
}
