/**
 * 全屏工作区外壳：替代弹窗，把整块视口交给复杂编辑器。
 * 页面级导航（返回大厅）在头部，工作区自己负责内部滚动。
 */

import React, { type ReactNode } from "react";
import { Button, Flex, Heading, Text } from "@radix-ui/themes";
import { ArrowLeft } from "lucide-react";
import "./workspace-shell.css";

interface WorkspaceShellProps {
	title: string;
	subtitle?: string;
	onBack: () => void;
	/** 头部右侧操作区，例如保存、新建 */
	actions?: ReactNode;
	children: ReactNode;
}

export const WorkspaceShell: React.FC<WorkspaceShellProps> = ({
	title,
	subtitle,
	onBack,
	actions,
	children,
}) => {
	return (
		<div className="workspace-shell">
			<header className="workspace-shell__header">
				<Button size="2" variant="soft" onClick={onBack} aria-label="返回大厅">
					<ArrowLeft size={16} /> 返回大厅
				</Button>
				<Flex direction="column" gap="0" className="workspace-shell__titles">
					<Heading size="5">{title}</Heading>
					{subtitle && <Text size="1" color="gray">{subtitle}</Text>}
				</Flex>
				{actions && <div className="workspace-shell__actions">{actions}</div>}
			</header>
			<main className="workspace-shell__body">{children}</main>
		</div>
	);
};

export default WorkspaceShell;
