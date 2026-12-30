// SQL result shapes are specified at each query, independently of the pg client.
export interface Transaction {
  query(sql: string, params?: unknown[]): Promise<unknown>
  one<Row>(sql: string, params?: unknown[]): Promise<Row | undefined>
  all<Row>(sql: string, params?: unknown[]): Promise<Row[]>
}

export type TeamWriter = <T>(
  work: (tx: Transaction) => Promise<T>,
  options?: { directory?: boolean; changed?: boolean | ((result: T) => boolean); change?: (result: T) => unknown },
) => Promise<T>
