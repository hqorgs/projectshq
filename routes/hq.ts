import { route } from '@stacksjs/router'
import { decide } from '../app/Support/cli-connect'
import './hq-provision'

route.post('/api/cli/connect', 'Actions/Hq/StartConnectAction').skipCsrf().rateLimit(10, 'minute')
route.get('/api/cli/connect/{code}/describe', request => decide(request, 'describe')).rateLimit(30, 'minute')
route.post('/api/cli/connect/{code}/approve', request => decide(request, 'approve')).rateLimit(10, 'minute')
route.post('/api/cli/connect/{code}/deny', request => decide(request, 'deny')).rateLimit(10, 'minute')
route.get('/api/cli/connect/{code}', 'Actions/Hq/CollectConnectAction').rateLimit(120, 'minute')
route.delete('/api/cli/credentials/{project}', 'Actions/Hq/RevokeCredentialsAction').rateLimit(30, 'minute')
route.post('/api/v1/integrations/deployments', 'Actions/Hq/RecordDeploymentAction').skipCsrf().rateLimit(120, 'minute')
route.get('/api/v1/usage', 'Actions/Hq/ShowUsageAction').rateLimit(60, 'minute')
route.get('/api/v1/summary', 'Actions/Hq/SummaryAction')
