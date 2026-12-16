(function(){
 var params=new URLSearchParams(location.search);
 var saved=params.get('theme')||localStorage.getItem('ws-mockup-theme')||'light';
 var root=document.documentElement;root.classList.add('booting');
 setTimeout(function(){root.classList.remove('booting')},120);
 if(saved==='dark')document.documentElement.dataset.theme='dark';
 var items=[
  ['prep','备稿','prep.html','<rect x="4" y="4" width="7" height="7"/><rect x="13" y="4" width="7" height="7"/><rect x="4" y="13" width="7" height="7"/><path d="M13 16.5h7M16.5 13v7"/>'],
  ['home','稿面','index.html','<path d="M6 3h9l4 4v14H6z"/><path d="M9 11h7M9 15h7"/>'],
  ['schedule','排期','schedule.html','<rect x="4" y="5" width="16" height="15"/><path d="M4 10h16M9 3v4M15 3v4"/>'],
  ['insights','复盘','insights.html','<path d="M4 19l5-6 4 3 7-9"/>'],
  ['skills','技能','skills.html','<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/>']
 ];
 var bottom=[
  ['速记','<path d="M5 19h14M7 15l9-9 3 3-9 9H7z"/>'],
  ['模型','<path d="M12 3l3 6 6 3-6 3-3 6-3-6-6-3 6-3z"/>'],
  ['设置','<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>']
 ];
 // 稿纸（editor）属于「稿面」模块，不单独占导航位
 var on=document.body.dataset.page==='editor'?'home':document.body.dataset.page, h='';
 items.forEach(function(i){h+='<a href="'+i[2]+'" class="'+(i[0]===on?'on':'')+'"><svg viewBox="0 0 24 24">'+i[3]+'</svg>'+i[1]+'</a>'});
 h+='<div class="sp"></div>';
 bottom.forEach(function(i){h+='<a><svg viewBox="0 0 24 24">'+i[1]+'</svg>'+i[0]+'</a>'});
 var rail=document.querySelector('.rail');
 rail.innerHTML=h;
 // 样稿专用明暗开关：放在画面外角，不进侧栏（产品里明暗跟随宿主，皮肤切换只在设置里）
 var btn=document.createElement('button');btn.className='mock-theme';btn.type='button';btn.title='样稿预览：切换浅色 / 深色';btn.appendChild(document.createTextNode(''));if(!params.has('export'))document.body.appendChild(btn);
 function syncLabel(){
  var isDark=document.documentElement.dataset.theme==='dark';
  btn.lastChild.textContent=isDark?'样稿 · 看浅色':'样稿 · 看深色';
 }
 syncLabel();
 btn.addEventListener('click',function(e){
  e.preventDefault();
  var next=document.documentElement.dataset.theme==='dark'?'light':'dark';
  if(next==='dark')document.documentElement.dataset.theme='dark';
  else delete document.documentElement.dataset.theme;
  localStorage.setItem('ws-mockup-theme',next);
  syncLabel();
 });
})();
