import {api,errorText} from './api.js';
import {h,icon,openModal,toast,confirmDialog} from './ui.js';
const button=(label,fn,cls='')=>h('button',{type:'button',class:'btn '+cls,onclick:async e=>{const b=e.currentTarget;b.disabled=true;try{await fn();}catch(error){toast(errorText(error),'error');}finally{b.disabled=false;}}},label);
const field=(label,input)=>h('label',{class:'upgrade-field'},h('span',{},label),input);
const input=(placeholder,max=100)=>h('input',{class:'input',placeholder,maxLength:max});
const cache=new Map(),cards=new Map();
const replace=(el,...nodes)=>el.replaceChildren(...nodes.flat(Infinity).filter(n=>n!=null&&n!==false));
export function pollCard(message){
 const root=h('section',{class:'poll-card'});cards.set(message.id,{root,message});if(cards.size>200)cards.delete(cards.keys().next().value);let selected=new Set();
 function draw(p){if(!root.isConnected&&root.childNodes.length)return;selected=new Set(p.myOptions);const voted=p.myOptions.length>0,locked=p.closed||p.quiz&&voted;
  replace(root,h('small',{class:'poll-kind'},p.quiz?'Викторина · один ответ':'Анонимное голосование'+(p.multiple?' · несколько вариантов':'')),h('h3',{},p.question),...p.options.map((label,i)=>{
   const count=p.counts?.[i],pct=p.total&&count!=null?Math.round(100*count/p.total):0;
   const check=h('input',{type:p.multiple?'checkbox':'radio',name:'poll-'+message.id,checked:selected.has(i),disabled:locked,onchange:()=>{if(!p.multiple)selected.clear();if(check.checked)selected.add(i);else selected.delete(i);}});
   return h('label',{class:'poll-option'+(p.correctOption===i?' poll-correct':''),style:{'--poll-fill':pct+'%'}},check,h('span',{},label),count!=null?h('small',{},pct+'% · '+count):null);
  }),h('p',{class:'poll-total','aria-live':'polite'},p.closed?'Опрос завершён · '+p.total+' участников':p.total+' участников'),
  !locked?button(voted?'Изменить голос':'Голосовать',async()=>{if(!selected.size)return toast('Выберите вариант');const r=await api.post('/polls/'+message.id+'/vote',{options:[...selected]});cache.set(message.id,r.poll);draw(r.poll);},'btn-primary'):null,
  p.quiz&&(voted||p.closed)&&p.correctOption!==undefined?h('p',{class:'poll-result',role:'status'},p.myOptions.includes(p.correctOption)?'Верно! '+(p.explanation||''):'Правильный ответ: '+p.options[p.correctOption]+'. '+(p.explanation||'')):null,
  !p.closed&&(p.authorId===pollCard.me?.()||pollCard.canManage?.(message.chatId))?button('Завершить опрос',async()=>{if(await confirmDialog('Завершить голосование? Новые голоса приниматься не будут.',{ok:'Завершить'})){const r=await api.post('/polls/'+message.id+'/close');cache.set(message.id,r.poll);draw(r.poll);}}):null);
 }
 const value=cache.get(message.id)||message.poll;if(value)draw(value);else root.append(h('p',{},'Загрузка опроса…'));
 api.get('/polls/'+message.id).then(({poll})=>{cache.set(message.id,poll);draw(poll);}).catch(error=>{if(!value)replace(root,h('p',{},errorText(error)));});return root;
}
export async function refreshPoll({messageId}){cache.delete(messageId);const card=cards.get(messageId);if(!card?.root.isConnected){cards.delete(messageId);return;}try{const {poll}=await api.get('/polls/'+messageId);cache.set(messageId,poll);card.root.replaceWith(pollCard({...card.message,poll}));}catch{}}
export function createPollModal(chat,onSent){
 const question=input('Вопрос',250),options=h('div',{class:'upgrade-stack'}),items=[];const correct=h('select',{class:'input','aria-label':'Правильный ответ'}),quiz=h('input',{type:'checkbox'}),multiple=h('input',{type:'checkbox'}),explanation=input('Объяснение ответа (необязательно)',500),error=h('p',{role:'status'});
 function add(){if(items.length>=10)return;const item=input('Вариант '+(items.length+1),100);items.push(item);options.append(item);const i=items.length-1;correct.append(h('option',{value:String(i)},'Вариант '+(i+1)));item.addEventListener('input',()=>{correct.options[i].textContent=item.value||'Вариант '+(i+1);});}
 add();add();const quizFields=h('div',{class:'upgrade-stack',hidden:true},field('Правильный ответ',correct),explanation);quiz.addEventListener('change',()=>{quizFields.hidden=!quiz.checked;if(quiz.checked)multiple.checked=false;multiple.disabled=quiz.checked;});
 let modal;const send=button('Отправить опрос',async()=>{error.textContent='';try{const r=await api.post('/chats/'+chat.id+'/polls',{question:question.value,options:items.map(i=>i.value),quiz:quiz.checked,multiple:multiple.checked,correctOption:quiz.checked?Number(correct.value):undefined,explanation:explanation.value});onSent(r.message);modal.close();}catch(e){error.textContent=e.code==='bad_poll'?'Введите вопрос и 2–10 разных непустых вариантов.':errorText(e);}},'btn-primary');
 modal=openModal({title:'Опрос или викторина',className:'upgrade-modal',body:h('div',{class:'upgrade-stack'},field('Вопрос',question),options,button('Добавить вариант',add),field('Несколько ответов',multiple),field('Викторина с правильным ответом',quiz),quizFields,h('p',{class:'muted'},'Голоса анонимны. В викторине ответ раскрывается после голосования, изменить выбор нельзя.'),error,send)});
}
export async function friendCard(id){
 const body=h('div',{class:'upgrade-stack'},h('p',{},'Загрузка карточки…'));openModal({title:'Карточка друга',className:'upgrade-modal',body});
 try{const data=await api.get('/friends/'+id+'/card');replace(body,h('h2',{},data.name),h('h3',{},'Общие интересы'),h('div',{class:'friend-tags'},...(data.commonInterests.length?data.commonInterests.map(tag=>h('span',{},tag)):[h('p',{class:'muted'},'Совпадений пока нет. Добавьте интересы в редакторе профиля.')])),h('h3',{},'Совместные достижения'),...data.achievements.map(a=>h('div',{class:'friend-achievement'},icon('star'),h('div',{},h('b',{},a.name),h('p',{},a.detail)))),!data.achievements.length?h('p',{class:'muted'},'Достижения появятся по мере общения.'):null);}catch(error){replace(body,h('p',{},errorText(error)));}
}
export function community2Modal(cm,onUpdated){
 const body=h('div',{class:'upgrade-stack'},h('p',{},'Загрузка…'));let data,active='events';
 const modal=openModal({title:cm.title+' · Сообщество 2.0',className:'upgrade-modal',body});
 const call=async(path,method='post',payload)=>{await api[method]('/communities/'+cm.id+'/'+path,payload);await load();await onUpdated?.();};
 async function load(){data=await api.get('/communities/'+cm.id+'/upgrade');draw();}
 function draw(){const content=h('div',{class:'upgrade-stack'});replace(body,h('div',{class:'upgrade-tabs'},...[['events','События'],['roles','Роли'],['sections','Разделы'],['appearance','Оформление']].map(([id,label])=>button(label,()=>{active=id;draw();},active===id?'btn-primary':''))),content);
  if(active==='events'){
   for(const event of data.events)content.append(h('article',{class:'community-event'},h('h3',{},event.title),h('time',{},new Date(event.starts_at).toLocaleString()),h('p',{},event.description),h('small',{},event.guests+' участников'),event.cancelled?h('b',{},'Отменено'):button(event.going?'Не пойду':'Буду участвовать',()=>call('events/'+event.id+'/attend','post',{going:!event.going})),(data.canManage||event.author_id===pollCard.me?.())&&!event.cancelled?button('Отменить событие',async()=>{if(await confirmDialog('Отменить событие?',{ok:'Отменить событие',danger:true}))await call('events/'+event.id,'del');}):null));
   if(!data.events.length)content.append(h('p',{class:'muted'},'Запланированных событий пока нет.'));
   if(data.canEvents){const title=input('Название события',100),description=h('textarea',{class:'input',placeholder:'Описание',maxLength:1000}),date=h('input',{class:'input',type:'datetime-local'});content.append(h('h3',{},'Новое событие'),title,description,field('Дата и время · ваш часовой пояс',date),button('Создать событие',()=>{const startsAt=new Date(date.value).getTime();if(!title.value.trim()||!Number.isFinite(startsAt)||startsAt<=Date.now())return toast('Укажите название и время в будущем');return call('events','post',{title:title.value,description:description.value,startsAt});},'btn-primary'));}
  }else if(active==='appearance'){
   if(!data.canManage)return content.append(h('p',{},'Оформление меняют владелец и администраторы.'));
   const color=h('input',{type:'color',value:data.color}),banner=input('Короткая фраза сообщества',160);banner.value=data.banner;content.append(field('Акцент сообщества',color),field('Приветственная надпись',banner),button('Сохранить оформление',()=>call('appearance','patch',{color:color.value,banner:banner.value}),'btn-primary'));
  }else if(active==='sections'){
   for(const section of data.sections)content.append(h('div',{class:'upgrade-row'},h('span',{},section.name+' · '+section.chatIds.length+' каналов'),data.canManage?button('Удалить раздел',async()=>{if(await confirmDialog('Удалить раздел? Каналы сохранятся.',{ok:'Удалить',danger:true}))await call('sections/'+section.id,'del');}):null));
   if(data.canManage){const name=input('Название раздела',60),selected=new Set();content.append(h('h3',{},'Новый раздел'),name,...cm.channels.map(ch=>field(ch.title,h('input',{type:'checkbox',onchange:e=>{if(e.target.checked)selected.add(ch.id);else selected.delete(ch.id);}}))),button('Создать раздел',()=>call('sections','post',{name:name.value,chatIds:[...selected]}),'btn-primary'));}
  }else{
   content.append(h('p',{class:'muted'},'Собственные роли выделяют участников. Организаторам можно разрешить создание событий. Права администратора назначаются отдельно.'));
   for(const role of data.roles)content.append(h('div',{class:'upgrade-row'},h('b',{style:{color:role.color}},role.name+(role.canEvents?' · организатор':'')),data.canManage?button('Удалить роль',()=>call('roles/'+role.id,'del')):null));
   if(data.canManage){const name=input('Название роли',40),color=h('input',{type:'color',value:'#9a80e7'}),events=h('input',{type:'checkbox'});content.append(h('h3',{},'Новая роль'),name,field('Цвет',color),field('Разрешить создавать события',events),button('Создать роль',()=>call('roles','post',{name:name.value,color:color.value,canEvents:events.checked}),'btn-primary'),h('h3',{},'Роли участников'));
    const search=input('Найти участника',100),list=h('div',{class:'upgrade-stack'});content.append(search,list,h('small',{class:'muted'},'Показаны до 100 совпадений. Используйте поиск, чтобы найти участника.'));
    const members=()=>replace(list,...data.members.filter(m=>m.name.toLocaleLowerCase().includes(search.value.toLocaleLowerCase())).slice(0,100).map(member=>{const select=h('select',{class:'input','aria-label':'Роль: '+member.name},h('option',{value:'',selected:!member.labelId},'Без роли'),...data.roles.map(r=>h('option',{value:String(r.id),selected:member.labelId===r.id},r.name)));select.addEventListener('change',async()=>{select.disabled=true;try{await call('members/'+member.userId+'/label','put',{roleId:select.value?Number(select.value):null});}catch(e){toast(errorText(e),'error');select.disabled=false;}});return field(member.name,select);}));search.addEventListener('input',members);members();
   }
  }
 }
 load().catch(error=>replace(body,h('p',{},errorText(error))));return modal;
}
