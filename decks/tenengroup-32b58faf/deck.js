(function(){
var deck=document.getElementById('deck'),slides=[].slice.call(document.querySelectorAll('.slide')),N=slides.length,cur=1;
var bar=64;
function fit(){var s=Math.min(window.innerWidth/1920,(window.innerHeight-bar)/1080);document.documentElement.style.setProperty('--s',s)}
window.addEventListener('resize',fit);fit();
/* entrance animation targets: every direct child of each slide section except the full-bleed photo and notes */
slides.forEach(function(sl){var sec=sl.querySelector('section'),i=0;[].slice.call(sec.children).forEach(function(c){
 if(c.tagName==='ASIDE')return;
 if(c.tagName==='IMG'&&/width:\s*1920px/.test(c.getAttribute('style')||''))return;
 c.classList.add('rv');c.style.setProperty('--i',i++);});
 var glow=sl.querySelector('[style*="background:#D9A441"]');if(glow&&/compounding|system/.test(sl.dataset.name))glow.classList.add('pulse');});
var dots=[].slice.call(document.querySelectorAll('.dot')),count=document.getElementById('count'),prev=document.getElementById('prev'),next=document.getElementById('next');
var S3=slides[2],S4=slides[3],lock=0,nav=0;
function pair(on){S4.classList.toggle('in',on);S3.classList.toggle('out',on);setCur(on?4:3)}
function go(n){n=Math.max(1,Math.min(N,n));
 if(n===3||n===4){if(cur===3||cur===4){pair(n===4);return}
  nav=Date.now()+1100;pair(n===4);S3.scrollIntoView({behavior:'smooth',block:'start'});return}
 nav=Date.now()+1100;slides[n-1].scrollIntoView({behavior:'smooth',block:'start'})}
function stepNext(){go(cur+1)}function stepPrev(){go(cur-1)}
function setCur(n){cur=n;dots.forEach(function(d,i){d.classList.toggle('on',i===n-1)});count.textContent=n+' / '+N;prev.disabled=n===1;next.disabled=n===N;
 if(history.replaceState)history.replaceState(null,'','#slide-'+n)}
var io=new IntersectionObserver(function(es){es.forEach(function(e){if(!e.isIntersecting)return;var i=slides.indexOf(e.target)+1;
 if(i===4)return;
 e.target.classList.add('in');
 if(i===3){setCur(S4.classList.contains('in')?4:3);return}
 if(Date.now()>nav){if(i<3)pair(false);else if(i>4)pair(true)}
 setCur(i)})},{root:deck,threshold:.55});
slides.forEach(function(s,i){if(i!==3)io.observe(s)});
prev.addEventListener('click',stepPrev);next.addEventListener('click',stepNext);
dots.forEach(function(d){d.addEventListener('click',function(){go(+d.dataset.go)})});
document.addEventListener('keydown',function(e){var k=e.key;
 if(k==='ArrowDown'||k==='ArrowRight'||k==='PageDown'||k===' '){e.preventDefault();go(cur+1)}
 else if(k==='ArrowUp'||k==='ArrowLeft'||k==='PageUp'){e.preventDefault();go(cur-1)}
 else if(k==='Home'){e.preventDefault();go(1)}else if(k==='End'){e.preventDefault();go(N)}});
deck.addEventListener('wheel',function(e){if(Math.abs(e.deltaY)<4)return;var t=Date.now();
 if(t<lock){e.preventDefault();return}
 if((cur===3&&e.deltaY>0)||(cur===4&&e.deltaY<0)){e.preventDefault();lock=t+1000;pair(cur===3)}},{passive:false});
var ty=0;deck.addEventListener('touchstart',function(e){ty=e.touches[0].clientY},{passive:true});
deck.addEventListener('touchend',function(e){var d=ty-e.changedTouches[0].clientY,t=Date.now();if(Math.abs(d)<40||t<lock)return;
 if((cur===3&&d>0)||(cur===4&&d<0)){lock=t+1000;pair(cur===3)}},{passive:true});
var m=location.hash.match(/slide-(\d+)/);if(m){if(+m[1]===4){pair(true)}var s=slides[+m[1]===4?2:+m[1]-1];if(s){deck.style.scrollBehavior='auto';s.scrollIntoView();s.classList.add('in');deck.style.scrollBehavior=''}}else{slides[0].classList.add('in')}
setCur(m?+m[1]:1);
var hint=document.getElementById('hint');try{if(!sessionStorage.getItem('hintx')){hint.classList.add('show')}}catch(e){hint.classList.add('show')}
document.getElementById('hintx').addEventListener('click',function(){hint.classList.remove('show');try{sessionStorage.setItem('hintx','1')}catch(e){}});
})();