/* 柠檬音乐介绍站 · 交互 */
;(function () {
  const i18n = window.LemonSiteI18n
  if (!i18n) return

  let lang = i18n.detectLang()
  i18n.setLang(lang)

  const langBtn = document.getElementById('lang-toggle')
  if (langBtn) {
    langBtn.addEventListener('click', () => {
      lang = i18n.setLang(lang === 'zh' ? 'en' : 'zh')
    })
  }

  const nav = document.getElementById('site-nav')
  const toggle = document.getElementById('nav-toggle')
  if (toggle && nav) {
    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('is-open')
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false')
    })
    nav.querySelectorAll('a').forEach((a) => {
      a.addEventListener('click', () => {
        nav.classList.remove('is-open')
        toggle.setAttribute('aria-expanded', 'false')
      })
    })
  }

  const header = document.querySelector('.site-header')
  const onScroll = () => {
    if (!header) return
    header.classList.toggle('is-scrolled', window.scrollY > 12)
  }
  onScroll()
  window.addEventListener('scroll', onScroll, { passive: true })

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (!reduce && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('is-visible')
            io.unobserve(e.target)
          }
        })
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.12 },
    )
    document.querySelectorAll('.reveal').forEach((el) => io.observe(el))
  } else {
    document.querySelectorAll('.reveal').forEach((el) => el.classList.add('is-visible'))
  }
})()
