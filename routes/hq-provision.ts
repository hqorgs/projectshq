import { route } from '@stacksjs/router'
import { provisionProject } from '../app/Actions/ProvisionProjectAction'

export { verifyHqWebhookReplay } from '../app/Actions/ProvisionProjectAction'

route.post('/api/v1/projects/provision', provisionProject).maxBodySize(16 * 1024).parseBody(false).skipCsrf().rateLimit(30, 'minute')
