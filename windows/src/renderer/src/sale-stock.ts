import type { ProductWithStock } from '@shared/types'

export type SaleProductStock = Pick<ProductWithStock, 'usable' | 'branches' | 'branch_ids'>

export function usableInBranch(product: SaleProductStock, branchId?: number): number {
  return branchId == null ? product.usable : product.branches.find((branch) => branch.branch_id === branchId)?.usable ?? 0
}

export function keptInBranch(product: SaleProductStock, branchId?: number): boolean {
  return branchId == null || product.branch_ids.includes(branchId)
}

export function usableInOtherBranches(product: SaleProductStock, branchId: number): SaleProductStock['branches'] {
  return product.branches.filter((branch) => branch.branch_id !== branchId && branch.usable > 0)
}
