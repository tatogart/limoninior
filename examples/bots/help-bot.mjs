import {call,poll} from './client.mjs';
await poll(async update=>{if(update.message?.text?.startsWith('/'))await call('sendMessage',{chat_id:update.message.chat.id,text:'Hello! Use /help to see this help message.'});});
