import {defineConfig} from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
export default defineConfig(({mode})=>({
 main:{define:{__MOCK__:JSON.stringify(mode==='mock')}},
 preload:{},
 renderer:{plugins:[react(),tailwind()]}
}))
