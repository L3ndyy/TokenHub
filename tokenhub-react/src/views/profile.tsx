'use client';

import { motion } from 'framer-motion';
import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Separator } from '@/components/ui/separator';
import { Calendar, User, AlertTriangle, Shield, RefreshCw, LogOut, Key, CheckCircle } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';

const initials = 'Н';

export function ProfileView() {
  const { addToast } = useToast();

  const handleRenew = () => {
    addToast({ title: 'Открываю Telegram для продления...', type: 'info' });
  };

  const handleChangeKey = () => {
    addToast({ title: 'Функция смены ключа в разработке', type: 'info' });
  };

  const handleSupport = () => {
    addToast({ title: 'Открываю чат поддержки...', type: 'info' });
  };

  const handleCheckUpdate = () => {
    addToast({ title: 'Проверяю обновления...', type: 'info' });
  };

  return (
    <div className="space-y-6">
      {/* Profile Hero */}
      <Card className="relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-r from-purple-500/10 to-transparent" />
        <div className="relative flex items-start gap-6">
          <div className="relative flex-shrink-0">
            <div className="w-20 h-20 rounded-full bg-gradient-to-br from-purple-500 to-purple-700 flex items-center justify-center">
              <span className="text-3xl font-bold text-white">{initials}</span>
            </div>
            <motion.div
              animate={{ y: [0, -4, 0] }}
              transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
              className="absolute -bottom-2 -right-2 w-5 h-5 rounded-full bg-[var(--ok)] border-3 border-[var(--bg)] flex items-center justify-center"
            >
              <CheckCircle className="size-3 text-white" />
            </motion.div>
          </div>
          <div className="flex-1 pt-1">
            <div className="flex items-center gap-3 mb-2">
              <h2 className="text-2xl font-semibold">Пользователь</h2>
              <Badge variant="success">активен</Badge>
            </div>
            <p className="text-sm text-[var(--muted)]">с 12 ноября 2024</p>
          </div>
        </div>

        <div className="mt-6 space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-sm text-[var(--muted)]">Срок доступа</span>
              <span className="text-sm font-medium tabular-nums">18 из 30 дней</span>
            </div>
            <Progress value={18} max={30} />
            <p className="text-xs text-[var(--muted)]">Осталось 12 дней</p>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-sm text-[var(--muted)]">Токены</span>
              <span className="text-sm font-medium tabular-nums">12,4 / 50 млн</span>
            </div>
            <Progress value={12.4} max={50} />
            <p className="text-xs text-[var(--muted)]">Использовано 25% квоты</p>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap gap-3">
          <Button onClick={handleRenew} className="flex-1 sm:flex-none">
            <Calendar className="size-4 mr-2" />
            Продлить
          </Button>
          <Button variant="outline" onClick={handleChangeKey} className="flex-1 sm:flex-none">
            <Key className="size-4 mr-2" />
            Сменить ключ
          </Button>
          <Button variant="outline" onClick={handleSupport} className="flex-1 sm:flex-none">
            <Shield className="size-4 mr-2" />
            Поддержка
          </Button>
        </div>
      </Card>

      {/* App info and features */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-medium">Приложение</h3>
            <Badge variant="secondary">v1.13.8</Badge>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-[var(--muted)]">Версия</span>
              <span className="font-medium">1.13.8</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-[var(--muted)]">Обновлений</span>
              <Button variant="ghost" size="sm" className="h-7 px-3">
                <RefreshCw className="size-3 mr-1" />
                Проверить
              </Button>
            </div>
          </div>
        </Card>

        <Card>
          <h3 className="font-medium mb-4">Что входит</h3>
          <ul className="space-y-2 text-sm text-[var(--text-2)]">
            <li className="flex items-center gap-2"><Key className="size-4 text-[var(--accent)]" /> Ключи из панели и переключение</li>
            <li className="flex items-center gap-2"><AlertTriangle className="size-4 text-[var(--accent)]" /> Каталог скиллов и обновления</li>
            <li className="flex items-center gap-2"><AlertTriangle className="size-4 text-[var(--accent)]" /> Память ассистента между сессиями</li>
            <li className="flex items-center gap-2"><AlertTriangle className="size-4 text-[var(--accent)]" /> Оплата и продление в Telegram</li>
          </ul>
        </Card>
      </div>

      {/* Key info */}
      <Card className="border-[var(--accent)] bg-[var(--accent-soft)]">
        <div className="flex items-center gap-3">
          <Shield className="size-5 text-[var(--accent)]" />
          <div>
            <p className="font-medium">Ключ доступа скрыт</p>
            <p className="text-sm text-[var(--muted)]">Посмотреть или скопировать его нельзя — только заменить на новый через «Сменить ключ».</p>
          </div>
        </div>
      </Card>
    </div>
  );
}