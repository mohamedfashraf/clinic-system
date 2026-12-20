import { describe, expect, it } from 'vitest'
import { keptInBranch, usableInBranch, usableInOtherBranches } from '../src/renderer/src/sale-stock'
import type { ProductWithStock } from '../src/shared/types'

const product = {
  usable: 7,
  branch_ids: [1, 2],
  branches: [
    { branch_id: 1, stock: 4, usable: 3 },
    { branch_id: 2, stock: 3, usable: 1 }
  ]
} as Pick<ProductWithStock, 'usable' | 'branch_ids' | 'branches'>

describe('sale branch stock', () => {
  it('uses only salable stock in the selected branch', () => {
    expect(usableInBranch(product, 1)).toBe(3)
    expect(usableInBranch(product, 2)).toBe(1)
    expect(usableInBranch(product, 3)).toBe(0)
    expect(usableInBranch(product)).toBe(7)
  })

  it('keeps track of branches that have the product and reports other usable stock', () => {
    expect(keptInBranch(product, 2)).toBe(true)
    expect(keptInBranch(product, 3)).toBe(false)
    expect(usableInOtherBranches(product, 1)).toEqual([{ branch_id: 2, stock: 3, usable: 1 }])
  })
})
