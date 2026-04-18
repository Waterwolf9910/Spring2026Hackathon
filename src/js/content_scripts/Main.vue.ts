import { createApp } from "vue"
import Main from "./Main.vue"
import { createPinia } from "pinia"

let root = document.createElement("div")
root.id = "gamble-slop-root"
document.appendChild(root)

const app = createApp(Main)

app.use(createPinia())

app.mount(root)

export default app;
