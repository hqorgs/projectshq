import type { DnsConfig } from '@stacksjs/types'
import process from 'node:process'

const boxIp = process.env.APP_SERVER_IP || '184.197.11.148'

export default {
  a: [
    { name: '@', address: boxIp, ttl: 600 },
  ],
  aaaa: [],
  cname: [],
  mx: [],
  txt: [],
  nameservers: [
    'curitiba.ns.porkbun.com',
    'fortaleza.ns.porkbun.com',
    'maceio.ns.porkbun.com',
    'salvador.ns.porkbun.com',
  ],
} satisfies DnsConfig
