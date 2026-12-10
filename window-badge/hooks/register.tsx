import type { Register } from 'claude-code'

// Claude's coral, so the window reads as Claude at a glance.
const CORAL = '#D97757'

export const register: Register = on => {
  on('ui.render', { component: 'AbovePrompt' }, ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }

    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box borderStyle="single" borderColor={CORAL} paddingX={1} justifyContent="center">
        <Text color={CORAL} bold>
          ✻  C L A U D E  ✻
        </Text>
      </Box>
    )
  })
}
