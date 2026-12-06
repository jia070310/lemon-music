import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router.js'
import { installPluginRouteGuard } from './stores/pluginUi.js'
import './styles/global.css'
import './utils/theme.js'
import { installAppTooltip } from './utils/tooltip.js'
import { registerServiceWorker } from './utils/pwa.js'
import { installRuntimeLog } from './utils/runtimeLog.js'
import { installGatewayAuthGuard } from './utils/gatewayAuth.js'

installRuntimeLog()
installGatewayAuthGuard()
installAppTooltip()
registerServiceWorker()
installPluginRouteGuard()
createApp(App).use(router).mount('#app')
