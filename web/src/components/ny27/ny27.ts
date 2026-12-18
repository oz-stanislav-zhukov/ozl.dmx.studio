export const ny27AdminUrl = 'https://ny27.ozliginus.com/admin'
export const ny27Icon = 'music-note-list'

const ru = {
  title: 'Заказы NY27',
  subtitle: 'Очередь музыкальных заявок на новогодний сет.',
  section: 'Админка NY27',
  description: 'Войди на сайте NY27, чтобы отметить сыгранные треки или убрать заявки из очереди. DMX Studio не получает твой пароль.',
  open: 'Открыть админку',
  opensSeparately: 'Откроется в отдельном окне или вкладке',
}

const en: typeof ru = {
  title: 'NY27 requests',
  subtitle: 'The track request queue for the New Year set.',
  section: 'NY27 admin',
  description: 'Sign in to NY27 to mark tracks as played or remove requests from the queue. DMX Studio does not receive your password.',
  open: 'Open admin',
  opensSeparately: 'Opens in a separate window or tab',
}

export const ny27Copy = (locale: string) => locale === 'ru' ? ru : en
