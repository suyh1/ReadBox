import { createApp } from 'vue'
import './style.css'
import App from './App.vue'
import { attachAndroid } from './reader/android'

createApp(App).mount('#app')
if (location.protocol === 'moz-extension:') attachAndroid()
