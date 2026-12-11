import dnd = require("vuetable-dnd");
import vue2 = require("vuetable-dnd/vue2");
import vue3 = require("vuetable-dnd/vue3");

const entries: [typeof dnd, typeof dnd] = [vue2, vue3];
const wrapper: typeof dnd.VuetableDraggable = vue3.VuetableDraggable;
void [entries, wrapper];
