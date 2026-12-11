/**
 * 认证面板组件
 *
 * 只需输入用户名即可进入大厅；密码可留空，填写后即成为账号密码。
 */

import React, { useId, useState, useCallback, useEffect } from 'react';
import { Badge, Box, Button, Card, Flex, Heading, Separator, Text, TextField } from '@radix-ui/themes';
import { LoaderCircle, LockKeyhole, User } from 'lucide-react';
import { BASE_PATH } from '@/config';
import { notify } from '@/ui/shared/Notification';

interface AuthPageProps {
	connected: boolean;
	/** 认证失败时应抛出错误，消息即登录失败原因 */
	onAuthenticated: (username: string, password?: string) => Promise<void>;
}

type FieldKey = 'username' | 'password' | 'form';

/** 服务器密码类错误可在密码字段旁就地提示 */
const PASSWORD_ERRORS = ['密码错误', '该账号已设置密码', '密码需要', '密码错误次数过多'];

export const AuthPage: React.FC<AuthPageProps> = ({ connected, onAuthenticated }) => {
	const [username, setUsername] = useState('');
	const [password, setPassword] = useState('');
	const [isLoading, setIsLoading] = useState(false);
	const [error, setError] = useState<{ field: FieldKey; message: string } | null>(null);
	const secure = typeof window !== 'undefined' && window.location.protocol === 'https:';
	const baseId = useId();
	const usernameId = `${baseId}-username`;
	const passwordId = `${baseId}-password`;

	useEffect(() => {
		const saved = localStorage.getItem('stfcs_username');
		if (saved) setUsername(saved);
	}, []);

	const handleSubmit = useCallback(async () => {
		if (isLoading) return;
		const trimmed = username.trim();
		if (!trimmed) {
			setError({ field: 'username', message: '请输入指挥官代号' });
			return;
		}
		if (!connected) {
			setError({ field: 'form', message: '尚未连接到指挥服务器' });
			return;
		}
		if (password && password.length < 6) {
			setError({ field: 'password', message: '密码至少 6 位' });
			return;
		}

		setIsLoading(true);
		setError(null);

		try {
			await onAuthenticated(trimmed, password || undefined);
		} catch (e) {
			const message = e instanceof Error && e.message ? e.message : '连接失败';
			console.error('[AuthPanel] Error:', e);
			setError({ field: PASSWORD_ERRORS.some((prefix) => message.startsWith(prefix)) ? 'password' : 'form', message });
			notify.error(message);
			setPassword('');
		} finally {
			setIsLoading(false);
		}
	}, [username, password, onAuthenticated, connected, isLoading]);

	const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
		if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
			e.preventDefault();
			void handleSubmit();
		}
	}, [handleSubmit]);

	const canSubmit = connected && username.trim().length > 0 && !isLoading;

	return (
		<div className="radix-auth-shell">
			<div className="radix-grid-bg" />
			<Card className="radix-surface-card" size="4">
				<Flex gap="6" direction={{ initial: 'column', md: 'row' }}>
					<Flex direction="column" justify="between" gap="5" className="radix-auth-side">
						<Box>
							<Flex align="center" gap="2" mb="2">
								<Text className="radix-auth-logo">◈</Text>
								<Heading size="8" mb="0">STFCS</Heading>
							</Flex>
							<Text color="gray" size="3">战术指挥系统</Text>
							<Separator my="4" size="4" />
							<Flex direction="column" gap="2">
								<Flex justify="between" align="center" gap="3">
									<Text size="2" color="gray">系统状态</Text>
									<Badge color={connected ? 'green' : 'amber'} variant="soft">
										{connected ? '在线' : '连接中'}
									</Badge>
								</Flex>
								<Flex justify="between" align="center" gap="3">
									<Text size="2" color="gray">入口路径</Text>
									<Badge variant="soft">{BASE_PATH}</Badge>
								</Flex>
								<Flex justify="between" align="center" gap="3">
									<Text size="2" color="gray">传输协议</Text>
									<Badge color={secure ? 'green' : 'gray'} variant="soft">
										{secure ? 'HTTPS' : 'HTTP'}
									</Badge>
								</Flex>
							</Flex>
						</Box>
						<Text size="1" color="gray">STFCS v2.0 (2026)</Text>
					</Flex>

					<Flex direction="column" gap="3" className="radix-auth-form-wrap">
						<Flex direction="column" gap="1">
							<Heading size="5">登录指挥终端</Heading>
							<Text size="1" color="gray">首次使用代号直接进入，系统会创建账号。</Text>
						</Flex>

						{error?.field === 'form' && (
							<Text role="alert" className="radix-inline-error">{error.message}</Text>
						)}

						<Box>
							<Flex justify="between" align="baseline" mb="1" gap="2">
								<Text as="label" htmlFor={usernameId} size="2" weight="medium">指挥官代号</Text>
								<Text size="1" color="gray">必填</Text>
							</Flex>
							<TextField.Root
								id={usernameId}
								size="3"
								value={username}
								onChange={(e) => setUsername(e.target.value)}
								onKeyDown={handleKeyDown}
								placeholder="输入用户名"
								maxLength={32}
								disabled={isLoading}
								aria-invalid={error?.field === 'username' || undefined}
								autoComplete="username"
								autoFocus
							>
								<TextField.Slot>
									<User size={14} />
								</TextField.Slot>
							</TextField.Root>
							{error?.field === 'username' && (
								<Text role="alert" size="1" className="radix-field-error">{error.message}</Text>
							)}
						</Box>

						<Box>
							<Flex justify="between" align="baseline" mb="1" gap="2">
								<Text as="label" htmlFor={passwordId} size="2" weight="medium">密码</Text>
								<Text size="1" color="gray">可选</Text>
							</Flex>
							<TextField.Root
								id={passwordId}
								size="3"
								type="password"
								value={password}
								onChange={(e) => setPassword(e.target.value)}
								onKeyDown={handleKeyDown}
								placeholder="未设密码可留空"
								maxLength={128}
								disabled={isLoading}
								aria-invalid={error?.field === 'password' || undefined}
								autoComplete="current-password"
							>
								<TextField.Slot>
									<LockKeyhole size={14} />
								</TextField.Slot>
							</TextField.Root>
							<Text size="1" color={error?.field === 'password' ? undefined : 'gray'} className={error?.field === 'password' ? 'radix-field-error' : undefined} mt="1">
								{error?.field === 'password'
									? error.message
									: '已设密码须填写；留空填写则把本次输入设为密码（至少 6 位）。'}
							</Text>
						</Box>

						<Button
							size="3"
							onClick={handleSubmit}
							disabled={!canSubmit}
							aria-busy={isLoading}
							data-magnetic
						>
							{isLoading ? <LoaderCircle size={16} className="radix-spin" /> : <LockKeyhole size={16} />}
							{isLoading ? '连接中...' : '进入系统'}
						</Button>
						<Text size="1" color="gray">
							{connected ? '按 Enter 提交' : '服务器未连接，恢复后自动可提交'}
						</Text>
					</Flex>
				</Flex>
			</Card>
		</div>
	);
};

export default AuthPage;
