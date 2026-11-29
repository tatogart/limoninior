import {h} from '../ui.js';
export function loadBeyondStyles(){
 if(!document.getElementById('limo-feature-styles'))document.head.append(h('link',{id:'limo-feature-styles',rel:'stylesheet',href:'/css/beyond.css'}));
}
