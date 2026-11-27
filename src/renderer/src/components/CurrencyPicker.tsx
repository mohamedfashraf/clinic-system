import { Group, Select, Text } from '@mantine/core'
import { Coins } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { mainCurrency } from '../format'

/**
 * "Show amounts in": All (converted to the main currency, the default) or one currency only.
 * Hidden while every sale is in the main currency.
 */
export function CurrencyPicker({ currencies, value, onChange }: { currencies: string[]; value: string; onChange: (v: string) => void }): JSX.Element | null {
  const { t } = useTranslation()
  const base = mainCurrency()
  if (currencies.length <= 1 && value === 'ALL') return null
  return (
    <Group gap={6} wrap="nowrap">
      <Coins size={16} color="var(--mantine-color-dimmed)" />
      <Text size="sm" c="dimmed">
        {t('dashboard.showIn')}
      </Text>
      <Select
        size="xs"
        w={210}
        aria-label={t('dashboard.showIn')}
        allowDeselect={false}
        value={value}
        onChange={(v) => onChange(v ?? 'ALL')}
        data={[
          { value: 'ALL', label: t('dashboard.allCurrencies', { base }) },
          ...currencies.map((c) => ({ value: c, label: t('dashboard.onlyCurrency', { currency: c }) }))
        ]}
        comboboxProps={{ transitionProps: { duration: 0 } }}
      />
    </Group>
  )
}
