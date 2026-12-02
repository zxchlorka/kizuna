import { describe, expect, it } from 'vitest'
import { buildConnectionInput, createConnectionForm, createConnectionFormFromConnection, type ConnectionFormValues } from '@/lib/connectionForms'
import type { Connection, KafkaConnectionInput } from '@/types/api'

describe('kafka schema registry', () => {
  const kafkaInput = (patch: Partial<ConnectionFormValues>) =>
    buildConnectionInput({ ...createConnectionForm('kafka'), ...patch }) as KafkaConnectionInput

  it('sends the registry block with a trimmed URL', () => {
    const input = kafkaInput({ kafkaRegistryUrl: ' http://sr:8081 ', kafkaRegistryUsername: ' u ', kafkaRegistryPassword: 'p' })
    expect(input.kafka_config.schema_registry).toEqual({ url: 'http://sr:8081', username: 'u', password: 'p' })
  })

  it('leaves the block out without a URL', () => {
    expect(kafkaInput({ kafkaRegistryUrl: '  ', kafkaRegistryUsername: 'u' }).kafka_config.schema_registry).toBeUndefined()
  })

  it('fills the form from a stored connection, password blank', () => {
    const connection = {
      id: 'c1',
      name: 'events',
      type: 'kafka',
      host: 'localhost',
      port: 9092,
      database: '',
      username: '',
      kafka_config: { brokers: ['localhost:9092'], schema_registry: { url: 'http://sr:8081', username: 'u' } },
    } as unknown as Connection
    const form = createConnectionFormFromConnection(connection)
    expect([form.kafkaRegistryUrl, form.kafkaRegistryUsername, form.kafkaRegistryPassword]).toEqual(['http://sr:8081', 'u', ''])
  })
})
