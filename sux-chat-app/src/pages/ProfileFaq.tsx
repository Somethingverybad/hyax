import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
import ScreenHeader from "@/components/ScreenHeader";
import { SettingsCard, SettingsTitle } from "@/components/settings";
import { canSeePurchases } from "@/lib/device";
import { useT } from "@/lib/i18n";
import { openExternal } from "@/lib/linkify";

function Question({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-body font-medium [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown aria-hidden className="h-5 w-5 shrink-0 text-subtle group-open:rotate-180" />
      </summary>
      <div className="space-y-3 px-4 pb-4 text-small leading-relaxed">{children}</div>
    </details>
  );
}

const action = "flex min-h-11 items-center justify-between gap-2 rounded-md bg-surface-4 px-3 py-2 text-left font-medium";

function Shortcut({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className={action}>{children}<ChevronRight aria-hidden className="h-4 w-4 shrink-0" /></Link>;
}

export default function ProfileFaq() {
  const t = useT();
  const showPzd = canSeePurchases();
  return (
    <div className="h-screen flex flex-col bg-background text-foreground">
      <ScreenHeader title={t("ЧаВо?")} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-xl space-y-3 px-4 pt-4 pb-[calc(var(--sab,0px)+24px)]">
          <SettingsTitle>{t("Вайб")}</SettingsTitle>
          <SettingsCard>
            <Question title={t("Что такое вайб?")}>
              <p>{t("Вайб — это баллы за активность в WYX. Они растут, когда вы общаетесь, заботитесь о питомцах или получаете поддержку от других людей. Жалобы могут снизить ваш вайб.")}</p>
            </Question>
            <Question title={t("Что показывает вайбометр?")}>
              <p>{t("Вайбометр в профиле показывает ваш текущий счёт и уровень. Нажмите «Кто поднимал вайб и за что», чтобы посмотреть историю.")}</p>
              <p>{t("Если выключить звук входящих сообщений, другие увидят на вашем вайбометре минус. Баллы сохранятся, а свой настоящий счёт вы увидите в истории.")}</p>
              <Shortcut to="/profile/vibe">{t("История вайба")}</Shortcut>
            </Question>
            <Question title={t("Как начисляется вайб?")}>
              <p>{t("За общение в личных, секретных и групповых чатах можно получить до 10 баллов в сутки, из них до 5 в одном чате. В начале для одного балла достаточно 3 сообщений. С ростом вайба понадобится 6, 10, 18 или 30.")}</p>
              <p>{t("Засчитывается не больше одного сообщения за 3 секунды. «Избранное» и личные чаты с ботами не учитываются.")}</p>
              <ul className="list-disc space-y-2 pl-5">
                <li>{t("+1 за голос в вашем профиле или лайк вашей сохранёнки.")}</li>
                <li>{t("+1 за уход за своим или чужим питомцем раз в сутки для каждого питомца.")}</li>
                <li>{t("+5 за голос за чужую идею или за лайк вашего плейлиста.")}</li>
                <li>{t("+10 за каждый лайк вашей идеи в «Долгом ящике».")}</li>
                <li>{t("+500 за друга, который зарегистрировался по вашей ссылке со своего устройства и начал общаться в трёх чатах с разными собеседниками.")}</li>
              </ul>
              <Shortcut to="/profile/referrals">{t("Пригласить друга")}</Shortcut>
            </Question>
            {showPzd && (
              <Question title={t("Для чего нужны PZD?")}>
                <p>{t("PZD — монеты WYX. За них можно выбрать особого питомца, купить иконку приложения или отправить подарок другу.")}</p>
                <p>{t("За каждую новую сотню вайба вы автоматически получаете 1 PZD. Вайб остаётся у вас. Если счёт снизится и снова достигнет той же сотни, второй раз награда не начислится.")}</p>
                <p>{t("Иногда питомец приносит монеты из похода. Они попадают в кошелёк после его возвращения.")}</p>
                <Shortcut to="/profile/pzd">{t("Кошелёк PZD")}</Shortcut>
              </Question>
            )}
          </SettingsCard>

          <SettingsTitle>{t("Питомцы и походы")}</SettingsTitle>
          <SettingsCard>
            <Question title={t("Кто такие питомцы?")}>
              <p>{t("Это виртуальные спутники. Нажмите «Добавить питомца» в профиле, выберите персонажа и дайте ему имя. Питомец может ходить с вами по чатам или гулять самостоятельно.")}</p>
              <p>{t("От ухода зависит настроение питомца. Раз в сутки его можно покормить или погладить. Друзья тоже могут за ним ухаживать.")}</p>
              <Shortcut to="/profile/pets">{t("Открыть питомцев")}</Shortcut>
            </Question>
            <Question title={t("Как предложить своего питомца?")}>
              <p>{t("В «Бестиарии» опишите внешность, характер и повадки питомца. Можно приложить фото и видео. Нажмите «Предложить». Описание и вложения увидят все, а ваше имя останется скрытым. За понравившихся питомцев можно голосовать.")}</p>
              <Shortcut to="/profile/bestiary">{t("Бестиарий")}</Shortcut>
              <p>{t("Хотите нарисовать питомца сами? В Студии WYX есть инструкция, исходники кота и просмотрщик анимаций. Проверьте своего персонажа, соберите папку в ZIP и отправьте архив команде WYX на почту.")}</p>
              <a className="inline-block select-text underline" href="mailto:Ancher001@yandex.ru">Ancher001@yandex.ru</a>
              <button type="button" className={action + " w-full"} onClick={() => openExternal("https://wyx.su/studio#/pets")}>
                {t("Питомцы в Студии WYX")}<ExternalLink aria-hidden className="h-4 w-4 shrink-0" />
              </button>
            </Question>
            <Question title={t("Что такое походы и как отправить питомца?")}>
              <p>{t("В походе питомец набирается опыта, ведёт дневник и ищет трофеи. Он может принести карточку или украшение. Находки вы получите, когда питомец вернётся.")}</p>
              <p>{t("Откройте «Походы и дневник» и включите самовыгул. Сытый питомец сам отправится в поход на 1,5–3 часа. Чтобы не ждать, нажмите «Отправить сейчас».")}</p>
              <p>{t("В режиме «Ходит со мной» обычных походов нет. Но очень голодный питомец может уйти искать еду на 4–6 часов. Из такой вылазки он не принесёт трофеи.")}</p>
              <Shortcut to="/profile/pets?tab=rpg">{t("Походы и дневник")}</Shortcut>
            </Question>
          </SettingsCard>
        </div>
      </div>
    </div>
  );
}
