export type DeliveryType = 'Door2Door' | 'Door2Branch'

export type DeliveryBranch = {
  name: string
  district: string | null
  province: string | null
  areas: string | null
}
